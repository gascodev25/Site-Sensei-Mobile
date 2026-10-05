-- SiteSensei client report email delivery schema.
-- This migration is idempotent so it can safely run during an ITEX deploy
-- after a prior manual db:push or a partially completed deploy.

BEGIN;

CREATE TABLE IF NOT EXISTS service_completion_inventory (
  id serial PRIMARY KEY,
  service_id integer NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  completion_date varchar(20) NOT NULL,
  consumables jsonb NOT NULL,
  equipment jsonb NOT NULL,
  updated_at timestamp DEFAULT now(),
  UNIQUE(service_id, completion_date)
);

ALTER TABLE clients
  ADD COLUMN IF NOT EXISTS email varchar(320);

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS receive_service_report_copies boolean NOT NULL DEFAULT false;

ALTER TABLE field_reports
  ADD COLUMN IF NOT EXISTS actual_equipment jsonb DEFAULT '[]'::jsonb;

ALTER TABLE field_reports
  ADD COLUMN IF NOT EXISTS started_at timestamp,
  ADD COLUMN IF NOT EXISTS finished_at timestamp;

CREATE TABLE IF NOT EXISTS field_report_email_deliveries (
  id serial PRIMARY KEY,
  service_id integer NOT NULL REFERENCES services(id),
  completion_date varchar(20) NOT NULL,
  recipient_email varchar(320),
  status varchar(40) NOT NULL DEFAULT 'pending',
  attempts integer NOT NULL DEFAULT 0,
  last_attempt_at timestamp,
  next_attempt_at timestamp,
  sent_at timestamp,
  provider_message_id varchar(255),
  last_error text,
  created_at timestamp DEFAULT now(),
  updated_at timestamp DEFAULT now()
);

ALTER TABLE field_report_email_deliveries
  ADD COLUMN IF NOT EXISTS provider_message_id varchar(255);

CREATE UNIQUE INDEX IF NOT EXISTS field_report_email_service_date_unique
  ON field_report_email_deliveries(service_id, completion_date);

CREATE INDEX IF NOT EXISTS field_report_email_status_idx
  ON field_report_email_deliveries(status, next_attempt_at);

COMMIT;