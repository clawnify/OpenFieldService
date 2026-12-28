import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { cpSync, existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const wrangler = require.resolve("wrangler/bin/wrangler.js");
const root = fileURLToPath(new URL("../", import.meta.url));
const database = "open-fieldservice-db";
const persistDirectory = process.argv.slice(2).find((arg) => !arg.startsWith("--"));
const persistArgs = persistDirectory ? ["--persist-to", persistDirectory] : [];
const env = { ...process.env, WRANGLER_SEND_METRICS: "false" };
const migration = readFileSync(new URL("../migrations/0002_ahli_orders.sql", import.meta.url), "utf8");

function execute(args) {
  return JSON.parse(execFileSync(process.execPath, [wrangler, "d1", "execute", database, "--local", ...persistArgs, ...args, "--json"], {
    cwd: root, encoding: "utf8", env,
  }));
}
const catalog = execute(["--command", "SELECT name, type FROM sqlite_master WHERE type IN ('table', 'index') AND sql IS NOT NULL"])[0].results;
const tables = new Set(catalog.filter((row) => row.type === "table").map((row) => row.name));
if (!tables.has("jobs") || !tables.has("providers") || !tables.has("service_areas")) {
  throw new Error("The jobs and AHLI provider tables must exist before the orders migration. No changes made.");
}
const columns = new Set(execute(["--command", "PRAGMA table_info(jobs)"])[0].results.map((column) => column.name));
const addedColumns = ["service_area_id", "order_status", "request_description", "contact_phone", "preferred_date", "internal_notes"];
const indexes = new Set(catalog.filter((row) => row.type === "index").map((row) => row.name));
const addedIndexes = ["idx_jobs_order_status", "idx_jobs_service_area", "idx_jobs_service_type", "idx_jobs_provider_order", "idx_provider_service_types_service", "idx_job_status_history_job_date"];
const missing = addedColumns.filter((name) => !columns.has(name));
const migrationNeeded = missing.length > 0
  || !tables.has("provider_service_types")
  || !tables.has("job_status_history")
  || addedIndexes.some((name) => !indexes.has(name));
if (!migrationNeeded) {
  process.stdout.write("AHLI orders migration is already applied. No changes made.\n");
  process.exit(0);
}

const backupDirectory = persistDirectory ? join(persistDirectory, "backups") : join(root, ".wrangler", "backups");
mkdirSync(backupDirectory, { recursive: true });
const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
const backupPath = join(backupDirectory, `ahli-orders-before-${timestamp}`);
const d1Directory = join(persistDirectory || join(root, ".wrangler", "state"), "v3", "d1");
if (!existsSync(d1Directory)) throw new Error(`Local D1 state was not found at ${d1Directory}; migration stopped without changing the database.`);
cpSync(d1Directory, join(backupPath, "v3", "d1"), { recursive: true, errorOnExist: true });

let sql = migration;
for (const column of addedColumns.filter((name) => columns.has(name))) {
  sql = sql.replace(new RegExp(`^ALTER TABLE jobs ADD COLUMN ${column} .*;\\s*$`, "m"), "");
}
const tempPath = join(tmpdir(), `ahli-orders-${process.pid}-${Date.now()}.sql`);
try {
  writeFileSync(tempPath, sql, "utf8");
  execute(["--file", tempPath]);
} finally {
  try { unlinkSync(tempPath); } catch {}
}
process.stdout.write(`AHLI orders migration applied. D1 backup: ${backupPath}\n`);
