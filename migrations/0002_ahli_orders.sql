-- AHLI order metadata extends the existing jobs table without rebuilding it.
ALTER TABLE jobs ADD COLUMN service_area_id TEXT REFERENCES service_areas(id) ON DELETE SET NULL;
ALTER TABLE jobs ADD COLUMN order_status TEXT CHECK(order_status IS NULL OR order_status IN ('new', 'in_review', 'awaiting_provider', 'confirmed', 'in_progress', 'completed', 'cancelled'));
ALTER TABLE jobs ADD COLUMN request_description TEXT NOT NULL DEFAULT '';
ALTER TABLE jobs ADD COLUMN contact_phone TEXT NOT NULL DEFAULT '';
ALTER TABLE jobs ADD COLUMN preferred_date TEXT NOT NULL DEFAULT '';
ALTER TABLE jobs ADD COLUMN internal_notes TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_jobs_order_status ON jobs(order_status, preferred_date);
CREATE INDEX IF NOT EXISTS idx_jobs_service_area ON jobs(service_area_id);
CREATE INDEX IF NOT EXISTS idx_jobs_service_type ON jobs(service_type_id);
CREATE INDEX IF NOT EXISTS idx_jobs_provider_order ON jobs(provider_id, order_status);

CREATE TABLE IF NOT EXISTS provider_service_types (
  provider_id TEXT NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  service_type_id TEXT NOT NULL REFERENCES service_types(id) ON DELETE CASCADE,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK(is_active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY(provider_id, service_type_id)
);
CREATE INDEX IF NOT EXISTS idx_provider_service_types_service ON provider_service_types(service_type_id, is_active);

CREATE TABLE IF NOT EXISTS job_status_history (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', abs(random() % 4) + 1, 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)))) CHECK(length(id) = 36 AND substr(id, 9, 1) = '-' AND substr(id, 14, 1) = '-' AND substr(id, 19, 1) = '-' AND substr(id, 24, 1) = '-' AND length(replace(id, '-', '')) = 32 AND lower(replace(id, '-', '')) NOT GLOB '*[^0-9a-f]*'),
  job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  previous_status TEXT CHECK(previous_status IS NULL OR previous_status IN ('new', 'in_review', 'awaiting_provider', 'confirmed', 'in_progress', 'completed', 'cancelled')),
  new_status TEXT NOT NULL CHECK(new_status IN ('new', 'in_review', 'awaiting_provider', 'confirmed', 'in_progress', 'completed', 'cancelled')),
  changed_at TEXT NOT NULL DEFAULT (datetime('now')),
  changed_by TEXT NOT NULL DEFAULT 'Operations',
  note TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_job_status_history_job_date ON job_status_history(job_id, changed_at, id);
