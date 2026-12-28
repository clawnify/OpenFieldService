import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, existsSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { once } from "node:events";

const require = createRequire(import.meta.url);
const wrangler = require.resolve("wrangler/bin/wrangler.js");
const directory = mkdtempSync(join(tmpdir(), "ahli-providers-test-"));
const env = {
  ...process.env,
  WRANGLER_SEND_METRICS: "false",
  CI: "true",
  AHLI_LOCAL_AUTH_ENABLED: "true",
  AHLI_LOCAL_AUTH_SECRET: "test-only-ahli-secret-for-wrangler-tests-2026",
};
let server;
let base;
let logs = "";
const roleCookies = new Map();
const customerId = "2e1ad632-67a2-4a45-bf90-8eb3c2446da1";
const jobId = "48ac118b-c4d5-4787-9db5-c5ac83b8dc26";
function cli(args) { return execFileSync(process.execPath, [wrangler, ...args], { env, encoding: "utf8" }); }
function sql(command) {
  return JSON.parse(cli(["d1", "execute", "open-fieldservice-db", "--local", "--persist-to", directory, "--command", command, "--json"]))[0].results;
}
async function selectLocalRole(role) {
  if (roleCookies.has(role)) return roleCookies.get(role);
  const response = await fetch(base + "/api/auth/local", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ role }),
  });
  const text = await response.text();
  assert.equal(response.status, 200, `select ${role}: ${text}`);
  assert.match(response.headers.get("set-cookie") ?? "", /^ahli_local_session=.+HttpOnly/);
  const cookie = response.headers.get("set-cookie").split(";")[0];
  roleCookies.set(role, cookie);
  return cookie;
}
async function api(method, path, body, status = 200, role = "Operations", extraHeaders = {}) {
  const response = await fetch(base + path, {
    method,
    headers: { "Content-Type": "application/json", Cookie: await selectLocalRole(role), ...extraHeaders },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  assert.equal(response.status, status, `${method} ${path}: ${text}`);
  return text ? JSON.parse(text) : null;
}

before(async () => {
  cli(["d1", "execute", "open-fieldservice-db", "--local", "--persist-to", directory, "--file", "src/server/schema.sql"]);
  sql(`INSERT INTO customers(id,name,phone) VALUES ('${customerId}','Existing AHLI customer','0911000000');
       INSERT INTO jobs(id,identifier,customer_id,notes) VALUES ('${jobId}','BEFORE-AHLI-1','${customerId}','Keep existing job');`);
  execFileSync(process.execPath, ["scripts/migrate-ahli-providers.mjs", directory], { cwd: process.cwd(), env, encoding: "utf8" });
  assert.equal(sql("SELECT COUNT(*) AS n FROM pragma_table_info('jobs') WHERE name = 'service_area_id'")[0].n, 0, "the fixture starts from the completed provider phase only");
  assert.equal(sql("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = 'job_status_history'")[0].n, 0);
  execFileSync(process.execPath, ["scripts/setup-db.mjs", directory], { cwd: process.cwd(), env, encoding: "utf8" });

  const backups = readdirSync(join(directory, "backups"));
  assert.equal(backups.length, 3, "all additive AHLI migrations must create complete pre-migration D1 backups");
  const backupDirectory = join(directory, "backups", backups.find((name) => name.startsWith("ahli-providers-before-")));
  assert.ok(existsSync(join(backupDirectory, "v3", "d1")), "the backup contains Wrangler's complete D1 state");
  const backupRows = JSON.parse(cli(["d1", "execute", "open-fieldservice-db", "--local", "--persist-to", backupDirectory, "--command", `SELECT identifier FROM jobs WHERE id = '${jobId}'`, "--json"]))[0].results;
  assert.equal(backupRows[0].identifier, "BEFORE-AHLI-1");
  const financeBackup = join(directory, "backups", backups.find((name) => name.startsWith("ahli-finance-before-")));
  assert.ok(existsSync(join(financeBackup, "v3", "d1")), "the finance migration keeps a full D1 backup");
  const financeBackupRows = JSON.parse(cli(["d1", "execute", "open-fieldservice-db", "--local", "--persist-to", financeBackup, "--command", `SELECT identifier FROM jobs WHERE id = '${jobId}'`, "--json"]))[0].results;
  assert.equal(financeBackupRows[0].identifier, "BEFORE-AHLI-1", "the pre-finance backup retains existing job data");
  assert.equal(sql("SELECT COUNT(*) AS n FROM customers WHERE id = '" + customerId + "'")[0].n, 1);
  assert.equal(sql("SELECT provider_id FROM jobs WHERE id = '" + jobId + "'")[0].provider_id, null);
  assert.equal(sql("SELECT order_status FROM jobs WHERE id = '" + jobId + "'")[0].order_status, null);
  assert.equal(sql("SELECT default_commission_rate_basis_points FROM ahli_financial_settings WHERE id = 1")[0].default_commission_rate_basis_points, 1500);
  assert.equal(sql("SELECT COUNT(*) AS n FROM financial_settings_history")[0].n, 0);

  const socket = createServer().listen(0, "127.0.0.1");
  await once(socket, "listening");
  const port = socket.address().port;
  await new Promise((resolve) => socket.close(resolve));
  base = `http://127.0.0.1:${port}`;
server = spawn(process.execPath, [
  wrangler,
  "dev",
  "--local",
  "--port", String(port),
  "--persist-to", directory,
  "--inspector-port", "0",
  "--var", "AHLI_LOCAL_AUTH_ENABLED:true",
  "--var", "AHLI_LOCAL_AUTH_SECRET:test-only-ahli-secret-for-wrangler-tests-2026",
], { env, stdio: ["ignore", "pipe", "pipe"] });
  server.stdout.on("data", (data) => { logs += data; });
  server.stderr.on("data", (data) => { logs += data; });
  for (let i = 0; i < 160; i++) {
    try { if ((await fetch(base + "/api/stats")).ok) return; } catch {}
    if (server.exitCode !== null) throw new Error(logs);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("Local API did not start: " + logs);
});

test("Cloudflare Access identity endpoint fails closed when server bindings are missing", async () => {
  const response = await fetch(base + "/api/auth/me");
  const body = await response.json();
  if (response.status === 401) {
    assert.match(body.error, /Choose a local development account/);
  } else {
    assert.equal(response.status, 503);
    assert.match(body.error, /not configured/i);
  }
});

test("Wrangler API rejects Operations commission changes and preserves the 15 percent setting", async () => {
  const operationsCookie = await selectLocalRole("Operations");
  const operations = await fetch(base + "/api/auth/me", { headers: { Cookie: operationsCookie } });
  assert.deepEqual(await operations.json(), { email: "operations@local.ahli", role: "Operations" });
  const originalSettings = await fetch(base + "/api/finance/settings", { headers: { Cookie: operationsCookie } });
  assert.equal((await originalSettings.json()).default_commission_rate_basis_points, 1500);
  const deniedRateUpdate = await fetch(base + "/api/finance/settings", {
    method: "PUT", headers: { Cookie: operationsCookie, "Content-Type": "application/json" },
    body: JSON.stringify({ default_commission_rate_basis_points: 1600 }),
  });
  assert.equal(deniedRateUpdate.status, 403);
  const settingsAfterDeniedUpdate = await fetch(base + "/api/finance/settings", { headers: { Cookie: operationsCookie } });
  assert.equal((await settingsAfterDeniedUpdate.json()).default_commission_rate_basis_points, 1500);

  const adminCookie = await selectLocalRole("Admin");
  const admin = await fetch(base + "/api/auth/me", { headers: { Cookie: adminCookie } });
  assert.deepEqual(await admin.json(), { email: "admin@local.ahli", role: "Admin" });
});

test("provider and order APIs require verified Admin or Operations sessions", async () => {
  const unknownId = "00000000-0000-4000-8000-000000000000";
  const anonymousPaths = [
    "/api/providers", "/api/service-areas",
    `/api/providers/${unknownId}/service-areas`,
    `/api/providers/${unknownId}/service-types`,
    "/api/orders", `/api/orders/${unknownId}`,
    `/api/order-provider-options?service_area_id=${unknownId}&service_type_id=${unknownId}`,
  ];
  for (const path of anonymousPaths) {
    const anonymous = await fetch(base + path);
    assert.equal(anonymous.status, 401, `anonymous GET ${path}`);
  }
  for (const role of ["Admin", "Operations"]) {
    const cookie = await selectLocalRole(role);
    for (const path of ["/api/providers", "/api/orders"]) {
      const response = await fetch(base + path, { headers: { Cookie: cookie } });
      assert.equal(response.status, 200, `${role} GET ${path}`);
    }
  }
});

test("remote AHLI migration fails closed without an explicit environment DB binding", () => {
  const result = spawnSync(process.execPath, ["scripts/migrate-ahli-remote.mjs"], { cwd: process.cwd(), encoding: "utf8" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Remote migrations require --database-id, --env, and --confirm-remote/);
  assert.doesNotMatch(result.stderr, /wrangler\.js/);

  const wrongEnvironment = spawnSync(process.execPath, [
    "scripts/migrate-ahli-remote.mjs", "--database-id", "00000000-0000-4000-8000-000000000000",
    "--env", "ahli-validation-missing-env", "--confirm-remote",
  ], { cwd: process.cwd(), encoding: "utf8" });
  assert.equal(wrongEnvironment.status, 1);
  assert.match(wrongEnvironment.stderr, /environment 'ahli-validation-missing-env' must define exactly one.*binding.*DB/i);
  assert.doesNotMatch(wrongEnvironment.stderr, /wrangler\.js/);

  const runner = readFileSync("scripts/migrate-ahli-remote.mjs", "utf8");
  assert.match(runner, /--yes", "--json/);
  assert.match(runner, /--yes", "--file"/);
});

after(async () => {
  if (server && server.exitCode === null) { const exited = once(server, "exit"); server.kill(); await exited; }
  rmSync(directory, { recursive: true, force: true });
});

test("providers and service areas can be managed without deleting records", async (t) => {
  let provider;
  let area;
  await t.test("creates and validates providers for individuals and businesses", async () => {
    provider = await api("POST", "/api/providers", {
      provider_type: "individual", display_name: "مقدم فردي", phone: "0933000000", email: "", address: "دمشق", notes: "اختبار",
    }, 201);
    assert.match(provider.id, /^[0-9a-f-]{36}$/);
    assert.equal(provider.status, "pending");
    const providerRecord = await api("GET", `/api/providers/${provider.id}`);
    assert.equal(typeof providerRecord.created_at, "string");
    assert.equal(typeof providerRecord.updated_at, "string");
    const { id, created_at, updated_at, service_area_count, ...editableFields } = providerRecord;
    await api("PUT", `/api/providers/${id}`, editableFields);
    await api("PUT", `/api/providers/${id}`, { ...editableFields, created_at, updated_at }, 400);
    assert.equal((await api("POST", "/api/providers", { provider_type: "business", display_name: "   " }, 400)).error.length > 0, true);
    const business = await api("POST", "/api/providers", { provider_type: "business", display_name: "شركة اختبار" }, 201);
    assert.equal(business.provider_type, "business");
    assert.equal((await api("GET", "/api/providers?search=فردي")).total, 1);
    await api("PUT", `/api/providers/${provider.id}`, { status: "active", legal_name: "اسم موثق" });
    assert.equal((await api("GET", `/api/providers/${provider.id}`)).status, "active");
    await api("PUT", `/api/providers/${provider.id}`, { status: "invalid" }, 400);
  });

  await t.test("creates service areas, validates parents and never deletes", async () => {
    area = await api("POST", "/api/service-areas", { name: "دمشق", governorate: "دمشق" }, 201);
    assert.equal(typeof area.created_at, "string");
    assert.equal(typeof area.updated_at, "string");
    const { id: areaId, created_at, updated_at, ...editableArea } = area;
    await api("PUT", `/api/service-areas/${areaId}`, editableArea);
    await api("PUT", `/api/service-areas/${areaId}`, { ...editableArea, created_at, updated_at }, 400);
    const subarea = await api("POST", "/api/service-areas", { name: "المزة", governorate: "دمشق", parent_area_id: area.id }, 201);
    assert.equal(subarea.parent_area_id, area.id);
    await api("POST", "/api/service-areas", { name: "دمشق", governorate: "دمشق" }, 409);
    await api("POST", "/api/service-areas", { name: "خطأ", governorate: "دمشق", parent_area_id: "00000000-0000-4000-8000-000000000000" }, 400);
    await api("PUT", `/api/service-areas/${area.id}`, { parent_area_id: area.id }, 400);
    await api("PUT", `/api/service-areas/${subarea.id}`, { is_active: 0 });
    assert.equal((await api("GET", "/api/service-areas")).service_areas.length, 1);
    assert.equal((await api("GET", "/api/service-areas?include_inactive=true")).service_areas.length, 2);
  });

  await t.test("links providers to service areas and associates providers with jobs", async () => {
    const subarea = (await api("GET", "/api/service-areas?include_inactive=true")).service_areas.find((item) => item.name === "المزة");
    await api("POST", `/api/providers/${provider.id}/service-areas`, { service_area_id: subarea.id }, 404);
    await api("PUT", `/api/service-areas/${subarea.id}`, { is_active: 1 });
    await api("POST", `/api/providers/${provider.id}/service-areas`, { service_area_id: subarea.id });
    assert.equal((await api("GET", `/api/providers/${provider.id}/service-areas`)).service_areas[0].provider_active, 1);
    assert.equal((await api("GET", "/api/providers")).providers.find((item) => item.id === provider.id).service_area_count, 1);
    // Retrying a successful link must reactivate the same composite-key row, not add another.
    await api("POST", `/api/providers/${provider.id}/service-areas`, { service_area_id: subarea.id });
    await api("POST", `/api/providers/${provider.id}/service-areas`, { service_area_id: subarea.id });
    assert.equal((await api("GET", `/api/providers/${provider.id}/service-areas`)).service_areas.length, 1);
    assert.equal(sql(`SELECT COUNT(*) AS n FROM provider_service_areas WHERE provider_id = '${provider.id}' AND service_area_id = '${subarea.id}'`)[0].n, 1);
    await api("PUT", `/api/providers/${provider.id}/service-areas/${subarea.id}`, { is_active: 0 });
    assert.equal((await api("GET", "/api/providers")).providers.find((item) => item.id === provider.id).service_area_count, 0);

    await api("PUT", `/api/jobs/${jobId}`, { provider_id: provider.id });
    assert.equal((await api("GET", `/api/jobs/${jobId}`)).job.provider_id, provider.id);
    const newJob = await api("POST", "/api/jobs", { customer_id: customerId, provider_id: provider.id, scheduled_date: "2026-12-25" }, 201);
    assert.equal(newJob.provider_id, provider.id);
    await api("PUT", `/api/jobs/${jobId}`, { provider_id: "00000000-0000-4000-8000-000000000000" }, 400);
    await api("PUT", `/api/jobs/${jobId}`, { provider_id: null });
    assert.equal((await api("GET", `/api/jobs/${jobId}`)).job.provider_id, null);
    const legacyInvoice = await api("POST", "/api/invoices", {
      customer_id: customerId, job_id: jobId, lines: [{ description: "Legacy maintenance", quantity: 1, unit_price: 25 }],
    }, 201);
    assert.ok(legacyInvoice.id, "legacy invoice creation remains available for ordinary jobs");
    await api("PUT", `/api/invoices/${legacyInvoice.id}`, { notes: "Updated ordinary legacy invoice" });
    assert.equal(sql(`SELECT notes FROM invoices WHERE id = '${legacyInvoice.id}'`)[0].notes, "Updated ordinary legacy invoice");
    await api("DELETE", `/api/invoices/${legacyInvoice.id}`);
    assert.equal(sql(`SELECT COUNT(*) AS n FROM invoices WHERE id = '${legacyInvoice.id}'`)[0].n, 0);
    await api("GET", "/api/openapi.json").then((doc) => {
      assert.ok(doc.paths["/api/providers"]);
      assert.ok(doc.paths["/api/service-areas"]);
      assert.ok(doc.paths["/api/providers/{id}/service-areas"]);
      assert.equal(doc.paths["/api/providers"].delete, undefined, "providers are never deleted by this phase");
      assert.equal(doc.paths["/api/service-areas/{id}"].delete, undefined, "service areas are never deleted by this phase");
    });
  });
});

test("AHLI order lifecycle validates provider qualifications and preserves history", async () => {
  const provider = (await api("GET", "/api/providers?page=1&limit=100")).providers.find((item) => item.status === "active");
  assert.ok(provider, "an active provider was prepared in the provider integration test");
  const area = (await api("GET", "/api/service-areas?include_inactive=true")).service_areas.find((item) => item.name === "المزة");
  assert.ok(area);
  await api("PUT", `/api/service-areas/${area.id}`, { is_active: 1 });
  const activeAreas = (await api("GET", "/api/service-areas")).service_areas;
  assert.ok(activeAreas.some((item) => item.id === area.id && item.name === "المزة"), "the active areas API provides Mazza to the order form without a provider filter");
  const unlinkedArea = activeAreas.find((item) => item.name === "دمشق" && item.id !== area.id);
  assert.ok(unlinkedArea, "the active service area is available even with no provider linked to it");
  await api("POST", `/api/providers/${provider.id}/service-areas`, { service_area_id: area.id });
  const serviceType = (await api("GET", "/api/service-types")).service_types[0];
  assert.ok(serviceType);
  const unassignedOrder = await api("POST", "/api/orders", {
    customer_id: customerId, service_type_id: serviceType.id, service_area_id: unlinkedArea.id,
    request_description: "طلب في منطقة بلا مقدم مرتبط", address: "دمشق", contact_phone: "رقم تجريبي", priority: "normal",
  }, 201);
  assert.equal(unassignedOrder.service_area_name, "دمشق");
  assert.equal(unassignedOrder.provider_id, null);
  await api("POST", `/api/providers/${provider.id}/service-types`, { service_type_id: serviceType.id });
  await api("POST", `/api/providers/${provider.id}/service-types`, { service_type_id: serviceType.id });
  assert.equal(sql(`SELECT COUNT(*) AS n FROM provider_service_types WHERE provider_id = '${provider.id}' AND service_type_id = '${serviceType.id}'`)[0].n, 1);
  const options = await api("GET", `/api/order-provider-options?service_area_id=${area.id}&service_type_id=${serviceType.id}`);
  assert.ok(options.providers.some((item) => item.id === provider.id));

  const order = await api("POST", "/api/orders", {
    customer_id: customerId, service_type_id: serviceType.id, service_area_id: area.id,
    request_description: "إصلاح تسرب مياه في المطبخ", address: "دمشق، المزة، شارع رئيسي، بناء 12",
    contact_phone: "رقم تجريبي", priority: "high", preferred_date: "2026-12-27", provider_id: provider.id,
    internal_notes: "الاتصال قبل الوصول", scheduled_time: "11:30",
  }, 201);
  assert.equal(order.order_status, "new");
  assert.equal(order.provider_id, provider.id);
  assert.equal(order.service_area_name, "المزة");

  // Both authorized roles can access nested provider and order routes.
  for (const role of ["Admin", "Operations"]) {
    await api("GET", `/api/providers/${provider.id}/service-areas`, undefined, 200, role);
    await api("GET", `/api/providers/${provider.id}/service-types`, undefined, 200, role);
    await api("GET", `/api/orders/${order.id}`, undefined, 200, role);
  }
  const editOptions = await api("GET", `/api/order-provider-options?service_area_id=${order.service_area_id}&service_type_id=${order.service_type_id}`);
  assert.ok(editOptions.providers.some((item) => item.id === provider.id), "the same provider options endpoint used by the edit form returns the qualified provider for the saved order's area and service");
  await api("DELETE", `/api/jobs/${order.id}`, undefined, 409);
  const orderBeforeLegacyUpdate = await api("GET", `/api/orders/${order.id}`);
  await api("PUT", `/api/jobs/${order.id}`, { address: "forged legacy update", status: "cancelled" }, 409);
  const orderAfterLegacyUpdate = await api("GET", `/api/orders/${order.id}`);
  assert.equal(orderAfterLegacyUpdate.order.address, orderBeforeLegacyUpdate.order.address);
  assert.equal(orderAfterLegacyUpdate.order.order_status, "new");
  await api("POST", "/api/invoices", {
    customer_id: customerId, job_id: order.id, lines: [{ description: "Blocked", quantity: 1, unit_price: 25 }],
  }, 409);
  assert.equal(sql(`SELECT COUNT(*) AS n FROM invoices WHERE job_id = '${order.id}'`)[0].n, 0);
  sql(`INSERT INTO invoices (identifier, customer_id, job_id, status, subtotal, tax_rate, tax_amount, total, notes, due_date)
       VALUES ('AHLI-LEGACY-INVOICE-1', '${customerId}', '${order.id}', 'draft', 25, 0, 0, 25, '', '')`);
  const linkedInvoice = sql("SELECT id FROM invoices WHERE identifier = 'AHLI-LEGACY-INVOICE-1'")[0];
  assert.ok(linkedInvoice?.id);
  await api("PUT", `/api/invoices/${linkedInvoice.id}`, { notes: "must not update" }, 409);
  await api("DELETE", `/api/invoices/${linkedInvoice.id}`, undefined, 409);
  assert.equal(sql(`SELECT COUNT(*) AS n FROM invoices WHERE id = '${linkedInvoice.id}'`)[0].n, 1);
  await api("POST", `/api/jobs/${order.id}/invoice`, undefined, 409);
  await api("DELETE", `/api/customers/${customerId}`, undefined, 409);
  await api("DELETE", `/api/service-types/${serviceType.id}`, undefined, 409);
  const initial = await api("GET", `/api/orders/${order.id}`);
  assert.equal(initial.status_history.length, 1);
  assert.equal(initial.status_history[0].previous_status, null);

  const pendingProvider = await api("POST", "/api/providers", { provider_type: "individual", display_name: "مقدم غير نشط", status: "pending" }, 201);
  await api("POST", `/api/providers/${pendingProvider.id}/service-areas`, { service_area_id: area.id });
  await api("POST", `/api/providers/${pendingProvider.id}/service-types`, { service_type_id: serviceType.id });
  await api("POST", "/api/orders", {
    customer_id: customerId, service_type_id: serviceType.id, service_area_id: area.id,
    request_description: "اختبار رفض مقدم غير نشط", address: "دمشق، المزة", contact_phone: "0933000000",
    priority: "normal", provider_id: pendingProvider.id,
  }, 400);

  await api("PUT", `/api/orders/${order.id}`, { request_description: "إصلاح التسرب وفحص الأنابيب", internal_notes: "تم التأكد من العنوان" });
  await api("PUT", `/api/orders/${order.id}`, { order_status: "in_review", status_note: "audit identity test" }, 200, "Operations", {
    "cf-access-authenticated-user-email": "admin@forged.example",
  });
  assert.equal(sql(`SELECT changed_by FROM job_status_history WHERE job_id = '${order.id}' ORDER BY rowid DESC LIMIT 1`)[0].changed_by, "operations@local.ahli");
  for (const status of ["awaiting_provider", "confirmed", "in_progress", "completed"]) {
    await api("PUT", `/api/orders/${order.id}`, { order_status: status, status_note: `ملاحظة ${status}` });
  }
  const detail = await api("GET", `/api/orders/${order.id}`);
  assert.equal(detail.order.order_status, "completed");
  assert.equal(detail.order.request_description, "إصلاح التسرب وفحص الأنابيب");
  assert.equal(detail.order.internal_notes, "تم التأكد من العنوان");
  assert.equal(detail.status_history.length, 6);
  assert.equal(detail.status_history.at(-1).previous_status, "in_progress");
  assert.equal(detail.status_history.at(-1).new_status, "completed");
  assert.equal(detail.status_history.at(-1).note, "ملاحظة completed");
  await api("PUT", `/api/orders/${order.id}`, { order_status: "in_review" }, 400);
  assert.equal((await api("GET", `/api/jobs/${order.id}`)).job.status, "completed", "legacy Jobs status remains synchronized");
  assert.equal((await api("GET", `/api/orders?status=completed&service_area_id=${area.id}&service_type_id=${serviceType.id}&provider_id=${provider.id}&date_from=2026-12-27&date_to=2026-12-27`)).total, 1);
  const quickOrder = await api("POST", "/api/orders", {
    customer_id: customerId, service_type_id: serviceType.id, service_area_id: area.id,
    request_description: "صيانة مكيف", address: "المزة", contact_phone: "رقم تجريبي",
    priority: "normal", preferred_date: "", provider_id: null,
  }, 201);
  assert.equal(quickOrder.preferred_date, "");
  await api("GET", "/api/openapi.json").then((doc) => {
    assert.ok(doc.paths["/api/orders"]);
    assert.ok(doc.paths["/api/orders/{id}"]);
    assert.ok(doc.paths["/api/order-provider-options"]);
  });
});

test("database setup reruns the additive migration safely", async () => {
  const backupsBefore = readdirSync(join(directory, "backups")).length;
  execFileSync(process.execPath, ["scripts/setup-db.mjs", directory], { cwd: process.cwd(), env, encoding: "utf8" });
  assert.equal(sql("SELECT COUNT(*) AS n FROM jobs WHERE identifier = 'BEFORE-AHLI-1'")[0].n, 1);
  assert.equal(sql("SELECT COUNT(*) AS n FROM providers")[0].n, 3);
  assert.equal(readdirSync(join(directory, "backups")).length, backupsBefore, "rerunning setup must not reapply migrations or create another backup");
});
