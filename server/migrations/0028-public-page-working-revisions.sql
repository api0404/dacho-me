-- Freeze live content on the first private edit, until explicit publication.
ALTER TABLE identity.public_pages
  ADD COLUMN published_content jsonb CHECK (published_content IS NULL OR jsonb_typeof(published_content)='object');
CREATE TABLE identity.public_page_published_images (
  page_id text PRIMARY KEY REFERENCES identity.public_pages(id) ON DELETE CASCADE,
  version text NOT NULL,
  mime text NOT NULL,
  bytes bytea NOT NULL
);
