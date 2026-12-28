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
const args = process.argv.slice(2);
const persistDirectory = args.find((arg) => !arg.startsWith("--"));
const persistArgs = persistDirectory ? ["--persist-to", persistDirectory] : [];
const env = { ...process.env, WRANGLER_SEND_METRICS: "false" };
const migration = readFileSync(new URL("../migrations/0001_ahli_providers.sql", import.meta.url), "utf8");

function wranglerCall(cliArgs, options = {}) {
  return execFileSync(process.execPath, [wrangler, ...cliArgs], {
    cwd: root,
    encoding: "utf8",
    env,
    ...options,
  });
}

function execute(cliArgs) {
  return wranglerCall(["d1", "execute", database, "--local", ...persistArgs, ...cliArgs]);
}

const catalog = JSON.parse(execute([
  "--command",
  "SELECT name, type FROM sqlite_master WHERE type IN ('table', 'index') AND sql IS NOT NULL",
  "--json",
]))[0].results;
const tableNames = new Set(catalog.filter((row) => row.type === "table").map((row) => row.name));
if (!tableNames.has("jobs")) throw new Error("The jobs table is missing. Run the database setup before the AHLI migration.");

const jobColumns = JSON.parse(execute(["--command", "PRAGMA table_info(jobs)", "--json"]))[0].results;
const hasProviderId = jobColumns.some((column) => column.name === "provider_id");
const expectedTables = ["providers", "service_areas", "provider_service_areas"];
const indexNames = new Set(catalog.filter((row) => row.type === "index").map((row) => row.name));
const expectedIndexes = [
  "idx_jobs_provider",
  "idx_providers_status_name",
  "idx_service_areas_governorate_name",
  "idx_service_areas_unique_parent_name",
  "idx_provider_service_areas_area",
];
const migrationNeeded = !hasProviderId
  || expectedTables.some((name) => !tableNames.has(name))
  || expectedIndexes.some((name) => !indexNames.has(name));
if (!migrationNeeded) {
  process.stdout.write("AHLI provider migration is already applied. No changes made.\n");
  process.exit(0);
}

// Copy the complete local D1 persistence directory before changing its schema.
// This preserves SQLite data plus its WAL/metadata files, including in isolated
// test databases where `wrangler d1 export` cannot accept --persist-to.
const backupDirectory = persistDirectory
  ? join(persistDirectory, "backups")
  : join(root, ".wrangler", "backups");
mkdirSync(backupDirectory, { recursive: true });
const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
const backupPath = join(backupDirectory, `ahli-providers-before-${timestamp}`);
const d1Directory = join(persistDirectory || join(root, ".wrangler", "state"), "v3", "d1");
if (!existsSync(d1Directory)) throw new Error(`Local D1 state was not found at ${d1Directory}; migration stopped without changing the database.`);
cpSync(d1Directory, join(backupPath, "v3", "d1"), { recursive: true, errorOnExist: true });

// SQLite has no ALTER TABLE ... ADD COLUMN IF NOT EXISTS. Re-running the
// migration is safe by omitting only that statement once its column exists;
// all tables and indexes use CREATE IF NOT EXISTS.
const sql = hasProviderId
  ? migration.replace(/^ALTER TABLE jobs ADD COLUMN provider_id TEXT REFERENCES providers\(id\) ON DELETE RESTRICT;\s*$/m, "")
  : migration;
if (!hasProviderId && jobColumns.length === 0) throw new Error("The jobs table has no columns; migration stopped without changing it.");

const tempPath = join(tmpdir(), `ahli-providers-${process.pid}-${Date.now()}.sql`);
try {
  writeFileSync(tempPath, sql, "utf8");
  execute(["--file", tempPath]);
} finally {
  // The migration file is disposable and contains schema only.
  try { unlinkSync(tempPath); } catch {}
}

process.stdout.write(`AHLI provider migration applied. D1 backup: ${backupPath}\n`);
