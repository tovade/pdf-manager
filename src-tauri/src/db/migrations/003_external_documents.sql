-- PDFs opened from outside the library: their file stays where it is (external_path) and
-- they are not part of the collection until saved to it. name_key/hash hold per-row
-- sentinels so the UNIQUE constraints never clash with library documents.
ALTER TABLE documents ADD COLUMN external_path TEXT;
ALTER TABLE documents ADD COLUMN external_hash TEXT;
CREATE UNIQUE INDEX documents_external_path ON documents(external_path)
    WHERE external_path IS NOT NULL;
