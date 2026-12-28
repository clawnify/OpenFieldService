-- AHLI phase 1: additive provider and service area model.
-- Existing records are never copied, rewritten, or deleted by this migration.

CREATE TABLE IF NOT EXISTS providers (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', abs(random() % 4) + 1, 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)))) CHECK(length(id) = 36 AND substr(id, 9, 1) = '-' AND substr(id, 14, 1) = '-' AND substr(id, 19, 1) = '-' AND substr(id, 24, 1) = '-' AND length(replace(id, '-', '')) = 32 AND lower(replace(id, '-', '')) NOT GLOB '*[^0-9a-f]*'),
  provider_type TEXT NOT NULL CHECK(provider_type IN ('individual', 'business')),
  display_name TEXT NOT NULL CHECK(length(trim(display_name)) > 0),
  legal_name TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'active', 'suspended', 'inactive')),
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS service_areas (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', abs(random() % 4) + 1, 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)))) CHECK(length(id) = 36 AND substr(id, 9, 1) = '-' AND substr(id, 14, 1) = '-' AND substr(id, 19, 1) = '-' AND substr(id, 24, 1) = '-' AND length(replace(id, '-', '')) = 32 AND lower(replace(id, '-', '')) NOT GLOB '*[^0-9a-f]*'),
  name TEXT NOT NULL CHECK(length(trim(name)) > 0),
  governorate TEXT NOT NULL CHECK(length(trim(governorate)) > 0),
  parent_area_id TEXT REFERENCES service_areas(id) ON DELETE RESTRICT,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK(is_active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(governorate, parent_area_id, name)
);

CREATE TABLE IF NOT EXISTS provider_service_areas (
  provider_id TEXT NOT NULL REFERENCES providers(id) ON DELETE RESTRICT,
  service_area_id TEXT NOT NULL REFERENCES service_areas(id) ON DELETE RESTRICT,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK(is_active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY(provider_id, service_area_id)
);

ALTER TABLE jobs ADD COLUMN provider_id TEXT REFERENCES providers(id) ON DELETE RESTRICT;

CREATE INDEX IF NOT EXISTS idx_jobs_provider ON jobs(provider_id);
CREATE INDEX IF NOT EXISTS idx_providers_status_name ON providers(status, display_name);
CREATE INDEX IF NOT EXISTS idx_service_areas_governorate_name ON service_areas(governorate, name);
CREATE UNIQUE INDEX IF NOT EXISTS idx_service_areas_unique_parent_name ON service_areas(governorate, ifnull(parent_area_id, ''), name);
CREATE INDEX IF NOT EXISTS idx_provider_service_areas_area ON provider_service_areas(service_area_id, is_active);
