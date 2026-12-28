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
const migration = readFileSync(new URL("../migrations/0003_ahli_finance.sql", import.meta.url), "utf8");

function execute(args) {
  return JSON.parse(execFileSync(process.execPath, [wrangler, "d1", "execute", database, "--local", ...persistArgs, ...args, "--json"], {
    cwd: root, encoding: "utf8", env,
  }));
}

const catalog = execute(["--command", "SELECT name, type FROM sqlite_master WHERE type IN ('table', 'index') AND sql IS NOT NULL"])[0].results;
const tables = new Set(catalog.filter((row) => row.type === "table").map((row) => row.name));
if (!["jobs", "providers", "job_status_history"].every((name) => tables.has(name))) {
  throw new Error("AHLI provider and orders tables must exist before the finance migration. No changes made.");
}
const indexNames = new Set(catalog.filter((row) => row.type === "index").map((row) => row.name));
const expectedTables = ["ahli_financial_settings", "financial_settings_history", "job_financials", "financial_adjustments"];
const expectedIndexes = ["idx_job_financials_provider_approved", "idx_job_financials_approved", "idx_financial_adjustments_account_date"];
const settings = tables.has("ahli_financial_settings")
  ? execute(["--command", "SELECT COUNT(*) AS n FROM ahli_financial_settings WHERE id = 1", "--json"])[0].results[0].n > 0
  : false;
if (expectedTables.every((name) => tables.has(name)) && expectedIndexes.every((name) => indexNames.has(name)) && settings) {
  process.stdout.write("AHLI finance migration is already applied. No changes made.\n");
  process.exit(0);
}

const backupDirectory = persistDirectory ? join(persistDirectory, "backups") : join(root, ".wrangler", "backups");
mkdirSync(backupDirectory, { recursive: true });
const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
const backupPath = join(backupDirectory, `ahli-finance-before-${timestamp}`);
const d1Directory = join(persistDirectory || join(root, ".wrangler", "state"), "v3", "d1");
if (!existsSync(d1Directory)) throw new Error(`Local D1 state was not found at ${d1Directory}; migration stopped without changing the database.`);
cpSync(d1Directory, join(backupPath, "v3", "d1"), { recursive: true, errorOnExist: true });

const tempPath = join(tmpdir(), `ahli-finance-${process.pid}-${Date.now()}.sql`);
try {
  writeFileSync(tempPath, migration, "utf8");
  execute(["--file", tempPath]);
} finally {
  try { unlinkSync(tempPath); } catch {}
}
process.stdout.write(`AHLI finance migration applied locally. D1 backup: ${backupPath}\n`);
