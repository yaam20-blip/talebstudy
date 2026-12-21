-- Phase 40: Per-School Dynamic White-Label Branding (Additive Only)
ALTER TABLE schools
  ADD COLUMN IF NOT EXISTS display_name VARCHAR(200),
  ADD COLUMN IF NOT EXISTS slogan VARCHAR(280),
  ADD COLUMN IF NOT EXISTS logo_url TEXT,
  ADD COLUMN IF NOT EXISTS primary_color VARCHAR(16),
  ADD COLUMN IF NOT EXISTS secondary_color VARCHAR(16),
  ADD COLUMN IF NOT EXISTS accent_color VARCHAR(16),
  ADD COLUMN IF NOT EXISTS branding_updated_at TIMESTAMPTZ;
