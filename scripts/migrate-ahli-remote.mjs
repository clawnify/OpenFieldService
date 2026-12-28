import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { mkdirSync, readFileSync, writeFileSync, unlinkSync, statSync } from "node:fs";
import { join } from "node:path";

// Deliberately not called by setup-db.mjs, pnpm dev, or any build lifecycle.
const args = process.argv.slice(2);
const valueAfter = (flag) => {
  const index = args.indexOf(flag);
  return index >= 0 ? args[index + 1] : undefined;
};
if (args.includes("--help")) {
  process.stdout.write("Usage: node scripts/migrate-ahli-remote.mjs --database-id <actual-id> --env <wrangler-env> --confirm-remote\n");
  process.exit(0);
}
const expectedId = valueAfter("--database-id");
const environment = valueAfter("--env");
if (!expectedId || !environment || !args.includes("--confirm-remote")) {
  throw new Error("Remote migrations require --database-id, --env, and --confirm-remote. No remote command was run.");
}
if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(expectedId)) throw new Error("The supplied D1 database ID is not a valid UUID. No remote command was run.");

const require = createRequire(import.meta.url);
const wrangler = require.resolve("wrangler/bin/wrangler.js");
const root = fileURLToPath(new URL("../", import.meta.url));
const config = readFileSync(join(root, "wrangler.toml"), "utf8");
if (!/^[a-zA-Z0-9_-]+$/.test(environment)) throw new Error("Invalid Wrangler environment name. No remote command was run.");
function tomlString(block, key) {
  return block.match(new RegExp("^\\s*" + key + "\\s*=\\s*(['\"])(.*?)\\1\\s*(?:#.*)?$", "m"))?.[2];
}
function arrayTableBlocks(source, header) {
  const lines = source.split(/\r?\n/);
  const blocks = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].trim() !== header) continue;
    let end = i + 1;
    while (end < lines.length && !/^\s*\[/.test(lines[end])) end++;
    blocks.push(lines.slice(i + 1, end).join("\n"));
    i = end - 1;
  }
  return blocks;
}
const envD1Header = `[[env.${environment}.d1_databases]]`;
const envD1Blocks = arrayTableBlocks(config, envD1Header);
const dbBindings = envD1Blocks.filter((block) => tomlString(block, "binding") === "DB");
if (dbBindings.length !== 1) {
  throw new Error(`Wrangler environment '${environment}' must define exactly one ${envD1Header} block with binding = "DB". Top-level D1 bindings are not inherited; no remote command was run.`);
}
const databaseName = tomlString(dbBindings[0], "database_name");
const configuredId = tomlString(dbBindings[0], "database_id");
if (!databaseName || !configuredId || configuredId !== expectedId || configuredId === "local") {
  throw new Error("The supplied database ID must match the real database_id in the selected environment's DB binding. No remote command was run.");
}

const tempDirectory = join(root, ".wrangler", "tmp");
mkdirSync(tempDirectory, { recursive: true });
const env = { ...process.env, WRANGLER_SEND_METRICS: "false" };
function wranglerCall(cliArgs) {
  return execFileSync(process.execPath, [wrangler, ...cliArgs], { cwd: root, encoding: "utf8", env, stdio: ["ignore", "pipe", "inherit"] });
}
function execute(cliArgs) {
  return JSON.parse(wranglerCall(["d1", "execute", databaseName, "--remote", "--env", environment, ...cliArgs, "--yes", "--json"]))[0].results;
}
function catalog() {
  return execute(["--command", "SELECT name, type FROM sqlite_master WHERE type IN ('table', 'index') AND sql IS NOT NULL"]);
}
const migrationFiles = [
  "migrations/0001_ahli_providers.sql",
  "migrations/0002_ahli_orders.sql",
  "migrations/0003_ahli_finance.sql",
];
const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
const backupDirectory = join(root, ".wrangler", "backups", "remote", expectedId);
mkdirSync(backupDirectory, { recursive: true });
const backupPath = join(backupDirectory, "ahli-before-" + timestamp + ".sql");

// Export must complete and create a non-empty SQL file before any DDL is sent.
wranglerCall(["d1", "export", databaseName, "--remote", "--env", environment, "--output", backupPath, "--skip-confirmation"]);
if (statSync(backupPath).size === 0) throw new Error("Remote D1 export was empty; migrations were not applied.");
process.stdout.write("Remote SQL backup created: " + backupPath + "\n");

function verifyBaselineSchema() {
  const rows = catalog();
  const tables = new Set(rows.filter((row) => row.type === "table").map((row) => row.name));
  const requiredTables = ["jobs", "customers", "service_types", "invoices"];
  const missingTables = requiredTables.filter((name) => !tables.has(name));
  if (missingTables.length) {
    throw new Error("The selected D1 database is missing expected OpenFieldService tables: " + missingTables.join(", ") + ". Backup created; no AHLI migrations were applied.");
  }
  const requiredColumns = {
    jobs: { id: "TEXT", customer_id: "TEXT", service_type_id: "TEXT", status: "TEXT" },
    customers: { id: "TEXT" }, service_types: { id: "TEXT" }, invoices: { id: "TEXT", job_id: "TEXT" },
  };
  for (const [table, expected] of Object.entries(requiredColumns)) {
    const info = execute(["--command", `PRAGMA table_info(${table})`]);
    const actual = new Map(info.map((column) => [column.name, { type: String(column.type).toUpperCase(), pk: Number(column.pk) }]));
    for (const [column, type] of Object.entries(expected)) {
      const found = actual.get(column);
      if (!found || found.type !== type || (column === "id" && found.pk !== 1)) {
        throw new Error(`Incompatible OpenFieldService baseline: ${table}.${column} must be ${type}${column === "id" ? " primary key" : ""}. Backup created; no AHLI migrations were applied.`);
      }
    }
    const invalidIds = execute(["--command", `SELECT COUNT(*) AS n FROM ${table} WHERE id IS NOT NULL AND (length(id) != 36 OR substr(id, 9, 1) != '-' OR substr(id, 14, 1) != '-' OR substr(id, 19, 1) != '-' OR substr(id, 24, 1) != '-' OR lower(replace(id, '-', '')) GLOB '*[^0-9a-f]*')`])[0]?.n ?? 0;
    if (invalidIds > 0) throw new Error(`Incompatible non-UUID identifiers found in ${table}.id. Backup created; no AHLI migrations were applied.`);
  }
}
verifyBaselineSchema();

function appliedProviders() {
  const rows = catalog();
  const tables = new Set(rows.filter((row) => row.type === "table").map((row) => row.name));
  const indexes = new Set(rows.filter((row) => row.type === "index").map((row) => row.name));
  const columns = new Set(execute(["--command", "PRAGMA table_info(jobs)"]).map((row) => row.name));
  return columns.has("provider_id")
    && ["providers", "service_areas", "provider_service_areas"].every((name) => tables.has(name))
    && ["idx_jobs_provider", "idx_providers_status_name", "idx_service_areas_governorate_name", "idx_service_areas_unique_parent_name", "idx_provider_service_areas_area"].every((name) => indexes.has(name));
}
function appliedOrders() {
  const rows = catalog();
  const tables = new Set(rows.filter((row) => row.type === "table").map((row) => row.name));
  const indexes = new Set(rows.filter((row) => row.type === "index").map((row) => row.name));
  const columns = new Set(execute(["--command", "PRAGMA table_info(jobs)"]).map((row) => row.name));
  return ["service_area_id", "order_status", "request_description", "contact_phone", "preferred_date", "internal_notes"].every((name) => columns.has(name))
    && ["provider_service_types", "job_status_history"].every((name) => tables.has(name))
    && ["idx_jobs_order_status", "idx_jobs_service_area", "idx_jobs_service_type", "idx_jobs_provider_order", "idx_provider_service_types_service", "idx_job_status_history_job_date"].every((name) => indexes.has(name));
}
function appliedFinance() {
  const rows = catalog();
  const tables = new Set(rows.filter((row) => row.type === "table").map((row) => row.name));
  const indexes = new Set(rows.filter((row) => row.type === "index").map((row) => row.name));
  return ["ahli_financial_settings", "financial_settings_history", "job_financials", "financial_adjustments"].every((name) => tables.has(name))
    && ["idx_job_financials_provider_approved", "idx_job_financials_approved", "idx_financial_adjustments_account_date"].every((name) => indexes.has(name))
    && tables.has("ahli_financial_settings")
    && execute(["--command", "SELECT COUNT(*) AS n FROM ahli_financial_settings WHERE id = 1"])[0]?.n > 0;
}
function applyFile(relativePath, sql) {
  const tempPath = join(tempDirectory, "ahli-remote-" + process.pid + "-" + Date.now() + ".sql");
  try {
    writeFileSync(tempPath, sql, "utf8");
    wranglerCall(["d1", "execute", databaseName, "--remote", "--env", environment, "--yes", "--file", tempPath]);
  } finally {
    try { unlinkSync(tempPath); } catch {}
  }
  process.stdout.write("Applied " + relativePath + "\n");
}

const jobsColumns = () => new Set(execute(["--command", "PRAGMA table_info(jobs)"]).map((row) => row.name));
if (!appliedProviders()) {
  const columns = jobsColumns();
  let sql = readFileSync(join(root, migrationFiles[0]), "utf8");
  if (columns.has("provider_id")) sql = sql.replace(/^ALTER TABLE jobs ADD COLUMN provider_id .*;\s*$/m, "");
  applyFile(migrationFiles[0], sql);
} else process.stdout.write("Migration 0001 already applied; skipped.\n");
if (!appliedOrders()) {
  if (!appliedProviders()) throw new Error("Provider migration did not complete; stopped before orders migration.");
  const columns = jobsColumns();
  let sql = readFileSync(join(root, migrationFiles[1]), "utf8");
  for (const column of ["service_area_id", "order_status", "request_description", "contact_phone", "preferred_date", "internal_notes"]) {
    if (columns.has(column)) sql = sql.replace(new RegExp("^ALTER TABLE jobs ADD COLUMN " + column + " .*;\\s*$", "m"), "");
  }
  applyFile(migrationFiles[1], sql);
} else process.stdout.write("Migration 0002 already applied; skipped.\n");
if (!appliedFinance()) {
  if (!appliedOrders()) throw new Error("Orders migration did not complete; stopped before finance migration.");
  applyFile(migrationFiles[2], readFileSync(join(root, migrationFiles[2]), "utf8"));
} else process.stdout.write("Migration 0003 already applied; skipped.\n");

if (!appliedProviders() || !appliedOrders() || !appliedFinance()) throw new Error("Post-migration verification failed. Review the backup before retrying.");
process.stdout.write("All AHLI migrations verified in order.\n");
