-- AHLI phase 3: additive financial accounting. Existing jobs and legacy invoices are untouched.

CREATE TABLE IF NOT EXISTS ahli_financial_settings (
  id INTEGER PRIMARY KEY CHECK(id = 1),
  default_commission_rate_basis_points INTEGER NOT NULL CHECK(default_commission_rate_basis_points BETWEEN 0 AND 10000),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_by TEXT NOT NULL DEFAULT 'system',
  change_token TEXT NOT NULL DEFAULT '',
  version INTEGER NOT NULL DEFAULT 1 CHECK(version > 0)
);

INSERT OR IGNORE INTO ahli_financial_settings(id, default_commission_rate_basis_points, updated_by)
VALUES (1, 1500, 'system');

CREATE TABLE IF NOT EXISTS financial_settings_history (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', abs(random() % 4) + 1, 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)))),
  previous_commission_rate_basis_points INTEGER NOT NULL CHECK(previous_commission_rate_basis_points BETWEEN 0 AND 10000),
  new_commission_rate_basis_points INTEGER NOT NULL CHECK(new_commission_rate_basis_points BETWEEN 0 AND 10000),
  changed_at TEXT NOT NULL DEFAULT (datetime('now')),
  changed_by TEXT NOT NULL,
  CHECK(previous_commission_rate_basis_points != new_commission_rate_basis_points)
);

CREATE TABLE IF NOT EXISTS job_financials (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', abs(random() % 4) + 1, 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)))),
  job_id TEXT NOT NULL UNIQUE REFERENCES jobs(id) ON DELETE RESTRICT,
  provider_id TEXT NOT NULL REFERENCES providers(id) ON DELETE RESTRICT,
  final_price_cents INTEGER NOT NULL CHECK(final_price_cents >= 0),
  commission_rate_basis_points INTEGER NOT NULL CHECK(commission_rate_basis_points BETWEEN 0 AND 10000),
  commission_cents INTEGER NOT NULL CHECK(commission_cents >= 0 AND commission_cents <= final_price_cents),
  provider_due_cents INTEGER NOT NULL CHECK(provider_due_cents >= 0 AND provider_due_cents <= final_price_cents),
  currency TEXT NOT NULL DEFAULT 'USD' CHECK(currency = 'USD'),
  approved_at TEXT NOT NULL DEFAULT (datetime('now')),
  approved_by TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_by TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version > 0),
  CHECK(commission_cents + provider_due_cents = final_price_cents)
);

CREATE TABLE IF NOT EXISTS financial_adjustments (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', abs(random() % 4) + 1, 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)))),
  job_financial_id TEXT NOT NULL REFERENCES job_financials(id) ON DELETE RESTRICT,
  previous_final_price_cents INTEGER CHECK(previous_final_price_cents IS NULL OR previous_final_price_cents >= 0),
  new_final_price_cents INTEGER NOT NULL CHECK(new_final_price_cents >= 0),
  previous_commission_rate_basis_points INTEGER CHECK(previous_commission_rate_basis_points IS NULL OR previous_commission_rate_basis_points BETWEEN 0 AND 10000),
  new_commission_rate_basis_points INTEGER NOT NULL CHECK(new_commission_rate_basis_points BETWEEN 0 AND 10000),
  previous_commission_cents INTEGER CHECK(previous_commission_cents IS NULL OR previous_commission_cents >= 0),
  new_commission_cents INTEGER NOT NULL CHECK(new_commission_cents >= 0),
  previous_provider_due_cents INTEGER CHECK(previous_provider_due_cents IS NULL OR previous_provider_due_cents >= 0),
  new_provider_due_cents INTEGER NOT NULL CHECK(new_provider_due_cents >= 0),
  currency TEXT NOT NULL DEFAULT 'USD' CHECK(currency = 'USD'),
  changed_at TEXT NOT NULL DEFAULT (datetime('now')),
  changed_by TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  CHECK(new_commission_cents + new_provider_due_cents = new_final_price_cents)
);

CREATE INDEX IF NOT EXISTS idx_job_financials_provider_approved ON job_financials(provider_id, approved_at, job_id);
CREATE INDEX IF NOT EXISTS idx_job_financials_approved ON job_financials(approved_at, job_id);
CREATE INDEX IF NOT EXISTS idx_financial_adjustments_account_date ON financial_adjustments(job_financial_id, changed_at, id);
