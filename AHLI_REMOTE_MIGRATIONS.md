# AHLI remote D1 migrations

This procedure is explicit and manual. `pnpm dev`, `pnpm db:setup`, tests, and builds do not call it. It has not been run against a remote or production database as part of this work.

## Prerequisites

1. Confirm the target Cloudflare account and environment with the AHLI owner.
2. Obtain the real D1 database ID from that account's Cloudflare dashboard or `wrangler d1 list`. Do not copy the current `database_id = "local"` placeholder.
3. Set the correct D1 `database_name` and actual `database_id` in the target `wrangler.toml` binding (including the intended `env.<name>.d1_databases` binding if the deployment uses one). Keep the binding name `DB`.
4. Authenticate Wrangler to the intended account, and check the configured account and environment before running the command.
5. Configure Cloudflare Access for the deployed hostname and API paths. The Worker must have `AHLI_ACCESS_ISSUER`, `AHLI_ACCESS_AUDIENCE`, `AHLI_ADMIN_EMAIL`, and `AHLI_OPERATIONS_EMAIL` bound as secrets/vars in that environment. The email bindings must identify separate Admin and Operations accounts. Local auth variables do not replace Access configuration.
6. Define exactly one D1 array-table binding named `DB` under the selected named Wrangler environment, for example `[[env.production.d1_databases]]`. Bindings are not inherited by named Wrangler environments. The runner refuses to fall back to the top-level `[[d1_databases]]` entry and compares the supplied ID with the selected environment's `DB` binding before making any Wrangler remote request.
7. Confirm that the target contains the expected OpenFieldService baseline tables and TEXT UUID identifiers for `jobs`, `customers`, `service_types`, and `invoices`. The runner verifies these conditions after creating the SQL backup and before applying any AHLI migration.

## Run

After reviewing the target and replacing the config placeholder with the real target binding:

```sh
pnpm db:migrate-ahli-remote --database-id <actual-d1-uuid> --env <wrangler-environment> --confirm-remote
```

The required ID and explicit confirmation prevent an accidental invocation with the placeholder. The script first exports a SQL backup using `wrangler d1 export --remote`; it stops if the export fails or is empty. The backup is written under `.wrangler/backups/remote/<database-id>/` and must be retained securely. It then verifies the expected OpenFieldService baseline schema and UUID-compatible TEXT identifiers, inspects AHLI tables, columns, and indexes, applies `0001_ahli_providers.sql`, `0002_ahli_orders.sql`, and `0003_ahli_finance.sql` in order, omits already-present `ALTER TABLE jobs ADD COLUMN` statements, skips migrations already present, and verifies the final schema. Remote `d1 execute` commands use Wrangler's `--yes` flag; the backup export uses `--skip-confirmation`.

The three source migration files are additive: they create AHLI tables and indexes and add nullable/defaulted columns to `jobs`; they do not drop or rebuild original tables. The runner backs up before applying any one of the migrations, never handles or uploads data beyond Wrangler's D1 export/execute operations, and does not issue a migration against production during this task.

## Current deployment information

The repository currently contains `database_name = "open-fieldservice-db"` and the placeholder `database_id = "local"` in `wrangler.toml`. No real remote D1 ID or confirmed production binding is present in this checkout, so none is documented here. Retrieve the actual ID from Cloudflare and configure the matching D1 binding before use. Likewise, Access application and account credentials are not provisioned by this repository; set the four bindings above from the real Cloudflare Access application. Never invent or commit those values.

For local development, continue to use `pnpm db:setup` or `pnpm dev`; those use local D1 only.
