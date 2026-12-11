ALTER TABLE identity.public_pages
  ADD COLUMN page_type text NOT NULL DEFAULT 'profile' CHECK (page_type IN ('profile','project','article','blank')),
  ADD COLUMN layout_width text NOT NULL DEFAULT 'standard' CHECK (layout_width IN ('compact','standard','wide')),
  ADD COLUMN blocks jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(blocks)='array');

CREATE TABLE identity.public_page_assets (
  id uuid PRIMARY KEY,
  page_id text NOT NULL REFERENCES identity.public_pages(id) ON DELETE CASCADE,
  mime text NOT NULL CHECK (mime IN ('image/jpeg','image/png','image/webp')),
  bytes bytea NOT NULL CHECK (octet_length(bytes) BETWEEN 1 AND 2097152),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX public_page_assets_page ON identity.public_page_assets(page_id);
