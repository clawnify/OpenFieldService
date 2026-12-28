import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createSign, generateKeyPairSync } from "node:crypto";
import { createRequire } from "node:module";
import { readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const ts = require("typescript");
const wranglerRequire = createRequire(require.resolve("wrangler/bin/wrangler.js"));
const { Miniflare } = wranglerRequire("miniflare");
const root = fileURLToPath(new URL("..", import.meta.url));
const databaseName = `ahli-finance-test-${process.pid}`;
const adminId = "admin@ahli.test";
const operationsId = "operations@ahli.test";
const customerId = "06b60c77-4378-4e69-9c30-4a28ea937b15";
const providerA = "050880f8-6b8a-4a8a-877b-4f5583f5959b";
const providerB = "3ba948c2-464a-4f10-9316-c85101c773a7";
const completedA = "677c596d-172f-492e-9ed8-7d1778aff5c6";
const completedB = "137bf0ec-5713-417b-8ac7-2ebbcab57955";
const noProviderOrder = "af87e1d7-abd4-4bfa-8236-8afefce206df";
const incompleteOrder = "f04e3734-1f9e-4aee-8850-a1c090d102d1";
const issuer = `https://finance-test-${process.pid}.cloudflareaccess.com`;
const audience = "ahli-finance-test-audience";
const bindings = {
  AHLI_ACCESS_ISSUER: issuer,
  AHLI_ACCESS_AUDIENCE: audience,
  AHLI_ADMIN_EMAIL: "admin@ahli.test",
  AHLI_OPERATIONS_EMAIL: "operations@ahli.test",
};
let miniflare;
let db;
let app;
let calculateFinancialAmounts;
let createLocalAuthSession;
let privateKey;
let certificate;
const temporaryModules = [];

function sqlStatements(source) {
  const statements = [];
  let current = "";
  let inTrigger = false;
  for (const line of source.replace(/^\s*--.*$/gm, "").split("\n")) {
    if (!line.trim()) continue;
    current += `${line}\n`;
    if (/^\s*CREATE\s+TRIGGER\b/i.test(line)) inTrigger = true;
    if (inTrigger) {
      if (/^\s*END\s*;\s*$/i.test(line)) {
        statements.push(current.trim());
        current = "";
        inTrigger = false;
      }
    } else if (/;\s*$/.test(line)) {
      statements.push(current.trim());
      current = "";
    }
  }
  if (current.trim()) statements.push(current.trim());
  return statements;
}

function derLength(length) {
  if (length < 128) return Buffer.from([length]);
  let hex = length.toString(16);
  if (hex.length % 2) hex = `0${hex}`;
  const bytes = Buffer.from(hex, "hex");
  return Buffer.concat([Buffer.from([0x80 | bytes.length]), bytes]);
}
function der(tag, content) { return Buffer.concat([Buffer.from([tag]), derLength(content.length), content]); }
function makeToken(email) {
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: "RS256", kid: "finance-test-key" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify({ iss: issuer, aud: audience, exp: now + 300, nbf: now - 5, iat: now - 5, email })).toString("base64url");
  const input = `${header}.${payload}`;
  const signer = createSign("RSA-SHA256");
  signer.update(input);
  signer.end();
  return `${input}.${signer.sign(privateKey).toString("base64url")}`;
}
const accessFetcher = async (url) => {
  assert.equal(url, `${issuer}/cdn-cgi/access/certs`);
  return new Response(JSON.stringify({ public_certs: [{ kid: "finance-test-key", cert: certificate }] }));
};
function headers(email) {
  return { "Content-Type": "application/json", "Cf-Access-Jwt-Assertion": makeToken(email) };
}
async function api(method, path, email, body, expectedStatus = 200) {
  const response = await app.request(path, {
    method,
    headers: headers(email),
    body: body === undefined ? undefined : JSON.stringify(body),
  }, { ...bindings, DB: db });
  const text = await response.text();
  assert.equal(response.status, expectedStatus, `${method} ${path}: ${text}`);
  if (expectedStatus >= 500 && text && !text.trimStart().startsWith("{")) return text;
  return text ? JSON.parse(text) : null;
}
async function anonymousApi(path) {
  return app.request(path, { method: "GET" }, { ...bindings, DB: db });
}

before(async () => {
  const keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
  privateKey = keys.privateKey;
  const spki = keys.publicKey.export({ type: "spki", format: "der" });
  const certDer = der(0x30, der(0x30, Buffer.concat([
    der(0x02, Buffer.from([1])), der(0x30, Buffer.alloc(0)), der(0x30, Buffer.alloc(0)),
    der(0x30, Buffer.alloc(0)), der(0x30, Buffer.alloc(0)), spki,
  ])));
  certificate = `-----BEGIN CERTIFICATE-----\n${certDer.toString("base64")}\n-----END CERTIFICATE-----`;

  const authName = `.finance-test-auth-${process.pid}.mjs`;
  const financeName = `.finance-test-app-${process.pid}.mjs`;
  temporaryModules.push(join(root, "src/server", authName), join(root, "src/server", financeName));
  const compilerOptions = { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 };
  const authSource = readFileSync(join(root, "src/server/auth.ts"), "utf8");
  const financeSource = readFileSync(join(root, "src/server/finance.ts"), "utf8").replace('"./auth.js"', `"./${authName}"`);
  writeFileSync(temporaryModules[0], ts.transpileModule(authSource, { compilerOptions }).outputText);
  writeFileSync(temporaryModules[1], ts.transpileModule(financeSource, { compilerOptions }).outputText);
  const importedAuth = await import(new URL(`file://${temporaryModules[0]}`).href);
  const imported = await import(new URL(`file://${temporaryModules[1]}`).href);
  app = imported.createFinanceApp(accessFetcher);
  calculateFinancialAmounts = imported.calculateFinancialAmounts;
  createLocalAuthSession = importedAuth.createLocalAuthSession;

  miniflare = new Miniflare({
    script: "export default { fetch() { return new Response('test') } }",
    modules: true,
    d1Databases: { DB: databaseName },
    d1Persist: false,
  });
  db = await miniflare.getD1Database("DB");
  for (const file of ["src/server/schema.sql", "migrations/0001_ahli_providers.sql", "migrations/0002_ahli_orders.sql", "migrations/0003_ahli_finance.sql"]) {
    for (const statement of sqlStatements(readFileSync(join(root, file), "utf8"))) await db.prepare(statement).run();
  }
  await db.prepare("INSERT INTO customers(id,name,phone) VALUES (?, ?, ?)").bind(customerId, "Finance test customer", "0911000000").run();
  for (const [id, name] of [[providerA, "Provider A"], [providerB, "Provider B"]]) {
    await db.prepare("INSERT INTO providers(id,provider_type,display_name,status) VALUES (?, 'individual', ?, 'active')").bind(id, name).run();
  }
  for (const [id, identifier, status, provider] of [
    [completedA, "FIN-1", "completed", providerA],
    [completedB, "FIN-2", "completed", providerB],
    [noProviderOrder, "FIN-3", "completed", null],
    [incompleteOrder, "FIN-4", "in_progress", providerA],
  ]) {
    await db.prepare("INSERT INTO jobs(id,identifier,customer_id,provider_id,status,order_status) VALUES(?,?,?,?,?,?)")
      .bind(id, identifier, customerId, provider, status, status).run();
  }
});

after(async () => {
  if (miniflare) await miniflare.dispose();
  for (const path of temporaryModules) { try { unlinkSync(path); } catch {} }
});

test("financial API enforces roles and keeps exact, immutable commission snapshots with atomic history", async () => {
  assert.equal((await anonymousApi("/api/finance/settings")).status, 401);
  assert.deepEqual((await api("GET", "/api/finance/settings", adminId)).default_commission_rate_basis_points, 1500);
  assert.deepEqual((await api("GET", "/api/finance/settings", operationsId)).default_commission_rate_basis_points, 1500);
  const eligible = await api("GET", `/api/finance/eligible-orders?provider_id=${providerA}&search=FIN-1`, operationsId);
  assert.equal(eligible.total, 1);
  assert.equal(eligible.orders[0].id, completedA);
  await api("PUT", "/api/finance/settings", operationsId, { default_commission_rate_basis_points: 1800 }, 403);
  const first = await api("POST", `/api/orders/${completedA}/financials`, operationsId, { final_price_cents: 20000 }, 201);
  assert.equal(first.final_price_cents, 20000);
  assert.equal(first.commission_rate_basis_points, 1500);
  assert.equal(first.commission_cents, 3000);
  assert.equal(first.provider_due_cents, 17000);
  assert.equal(first.currency, "USD");
  assert.equal((await api("GET", `/api/finance/eligible-orders?provider_id=${providerA}`, operationsId)).total, 0);

  await api("PUT", "/api/finance/settings", adminId, { default_commission_rate_basis_points: 1750 });
  assert.equal((await api("GET", "/api/orders/" + completedA + "/financials", operationsId)).account.commission_rate_basis_points, 1500);
  const second = await api("POST", `/api/orders/${completedB}/financials`, adminId, { final_price_cents: 10001 }, 201);
  assert.equal(second.commission_rate_basis_points, 1750);
  assert.equal(second.commission_cents, 1750, "commission rounds to the nearest cent without floating-point math");
  assert.equal(second.provider_due_cents, 8251);

  await api("PUT", `/api/orders/${completedA}/financials`, operationsId, { final_price_cents: 20100 }, 200);
  await api("PUT", `/api/orders/${completedA}/financials`, operationsId, { final_price_cents: 20200, commission_rate_basis_points: 2000 }, 403);
  const adjustedByOperations = await api("GET", `/api/orders/${completedA}/financials`, adminId);
  assert.equal(adjustedByOperations.account.final_price_cents, 20100);
  assert.equal(adjustedByOperations.account.commission_rate_basis_points, 1500);
  assert.equal(adjustedByOperations.account.commission_cents, 3015);
  assert.equal(adjustedByOperations.adjustments.length, 2, "the forbidden rate edit must not add history");
  assert.equal(adjustedByOperations.adjustments[1].previous_final_price_cents, 20000);
  assert.equal(adjustedByOperations.adjustments[1].new_final_price_cents, 20100);

  await api("PUT", `/api/orders/${completedA}/financials`, adminId, {
    final_price_cents: 20501, commission_rate_basis_points: 2000, reason: "Approved correction",
  });
  const finalAccount = await api("GET", `/api/orders/${completedA}/financials`, operationsId);
  assert.equal(finalAccount.account.final_price_cents, 20501);
  assert.equal(finalAccount.account.commission_rate_basis_points, 2000);
  assert.equal(finalAccount.account.commission_cents, 4100);
  assert.equal(finalAccount.account.provider_due_cents, 16401);
  assert.equal(finalAccount.adjustments.length, 3);
  assert.equal(finalAccount.adjustments[2].previous_commission_rate_basis_points, 1500);
  assert.equal(finalAccount.adjustments[2].new_commission_rate_basis_points, 2000);
  assert.equal(finalAccount.adjustments[2].reason, "Approved correction");

  await db.prepare(`CREATE TRIGGER finance_adjustment_abort BEFORE INSERT ON financial_adjustments
    WHEN NEW.reason = 'force rollback' BEGIN SELECT RAISE(ABORT, 'simulated audit failure'); END`).run();
  await api("PUT", `/api/orders/${completedA}/financials`, adminId, { final_price_cents: 20800, reason: "force rollback" }, 500);
  const afterRollback = await api("GET", `/api/orders/${completedA}/financials`, operationsId);
  assert.equal(afterRollback.account.final_price_cents, 20501, "the account update rolls back if the audit insert fails");
  assert.equal(afterRollback.adjustments.length, 3, "failed updates do not leave an audit row");
  await db.prepare("DROP TRIGGER finance_adjustment_abort").run();

  await api("POST", `/api/orders/${completedA}/financials`, adminId, { final_price_cents: 20000 }, 409);
  await api("POST", `/api/orders/${incompleteOrder}/financials`, adminId, { final_price_cents: 20000 }, 400);
  await api("POST", `/api/orders/${noProviderOrder}/financials`, adminId, { final_price_cents: 20000 }, 400);
  await api("POST", `/api/orders/${completedA}/financials`, adminId, { final_price_cents: 20000.5 }, 400);

  assert.deepEqual(await api("GET", "/api/finance/summary", operationsId), {
    total_final_price_cents: 30502,
    total_commission_cents: 5850,
    total_provider_due_cents: 24652,
    accounted_orders: 2,
    currency: "USD",
  });
  const filtered = await api("GET", `/api/finance/orders?provider_id=${providerA}&date_from=2020-01-01&limit=10`, operationsId);
  assert.equal(filtered.total, 1);
  assert.equal(filtered.accounts[0].job_id, completedA);
  assert.equal((await api("GET", "/api/finance/orders?search=FIN-2", operationsId)).total, 1);
  assert.equal((await api("GET", "/api/finance/settings/history", operationsId)).history.length, 1);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM job_financials WHERE job_id = ?").bind(completedA).first()).n, 1);
});

test("finance dashboard data endpoints load on the fully migrated D1 schema", async () => {
  const requiredColumns = {
    ahli_financial_settings: ["default_commission_rate_basis_points", "updated_at", "updated_by", "version"],
    financial_settings_history: ["previous_commission_rate_basis_points", "new_commission_rate_basis_points", "changed_at", "changed_by"],
    job_financials: ["job_id", "final_price_cents", "commission_rate_basis_points", "commission_cents", "provider_due_cents", "currency", "approved_at"],
    financial_adjustments: ["job_financial_id", "previous_final_price_cents", "new_final_price_cents", "changed_at", "changed_by"],
  };
  for (const [table, columns] of Object.entries(requiredColumns)) {
    const actual = (await db.prepare(`PRAGMA table_info(${table})`).all()).results.map((column) => column.name);
    for (const column of columns) assert.ok(actual.includes(column), `migration 0003 must provide ${table}.${column}`);
  }

  const settings = await api("GET", "/api/finance/settings", adminId);
  assert.equal(Number.isInteger(settings.default_commission_rate_basis_points), true);
  assert.ok(settings.default_commission_rate_basis_points >= 0 && settings.default_commission_rate_basis_points <= 10000);
  const summary = await api("GET", "/api/finance/summary", adminId);
  assert.equal(typeof summary.total_final_price_cents, "number");
  assert.equal(typeof summary.total_commission_cents, "number");
  assert.equal(typeof summary.total_provider_due_cents, "number");
  assert.equal(typeof summary.accounted_orders, "number");
  assert.equal(summary.currency, "USD");
  const accounts = await api("GET", "/api/finance/orders?page=1&limit=25", adminId);
  assert.equal(Array.isArray(accounts.accounts), true);
  assert.equal(typeof accounts.total, "number");
  const eligible = await api("GET", "/api/finance/eligible-orders?page=1&limit=25", adminId);
  assert.equal(typeof eligible.total, "number");
  assert.equal(Array.isArray(eligible.orders), true);
});

test("local Admin and Operations sessions enforce the same financial API roles", async () => {
  const localBindings = { AHLI_LOCAL_AUTH_ENABLED: "true", AHLI_LOCAL_AUTH_SECRET: "local-test-signing-secret-with-more-than-32-bytes" };
  const noSession = await app.request("/api/finance/settings", { method: "GET" }, { ...localBindings, DB: db });
  assert.equal(noSession.status, 401, "valid local configuration without a selected role asks for a local account instead of returning the Access setup 503");
  async function localApi(method, path, role, body, expectedStatus = 200) {
    const localRequest = new Request("http://localhost:8787/api/auth/me");
    const session = await createLocalAuthSession(localRequest, localBindings, role);
    assert.ok(session);
    const response = await app.request(path, {
      method,
      headers: { Cookie: `ahli_local_session=${session}`, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }, { ...localBindings, DB: db });
    const text = await response.text();
    assert.equal(response.status, expectedStatus, `${method} ${path}: ${text}`);
    return text ? JSON.parse(text) : null;
  }

  await localApi("PUT", "/api/finance/settings", "Admin", { default_commission_rate_basis_points: 1650 });
  assert.equal((await localApi("GET", "/api/finance/settings", "Admin")).default_commission_rate_basis_points, 1650);
  await localApi("PUT", `/api/orders/${completedB}/financials`, "Operations", { final_price_cents: 10050 }, 200);
  await localApi("PUT", `/api/orders/${completedB}/financials`, "Operations", { commission_rate_basis_points: 1800 }, 403);
  const account = await localApi("GET", `/api/orders/${completedB}/financials`, "Operations");
  assert.equal(account.account.final_price_cents, 10050);
  assert.notEqual(account.account.commission_rate_basis_points, 1800);
});

test("commission calculation handles half-cent rounding exactly with integer arithmetic", async () => {
  assert.deepEqual(calculateFinancialAmounts(20000, 1500), { commission_cents: 3000, provider_due_cents: 17000 });
  assert.deepEqual(calculateFinancialAmounts(1, 5000), { commission_cents: 1, provider_due_cents: 0 });
  assert.deepEqual(calculateFinancialAmounts(1, 2500), { commission_cents: 0, provider_due_cents: 1 });
  assert.deepEqual(calculateFinancialAmounts(Number.MAX_SAFE_INTEGER, 10000), { commission_cents: Number.MAX_SAFE_INTEGER, provider_due_cents: 0 });
});
