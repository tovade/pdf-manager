-- Indexes for common queries and cascading deletes.
CREATE INDEX documents_parent ON documents(parent_document_id)
    WHERE parent_document_id IS NOT NULL;

CREATE INDEX documents_library_name ON documents(display_name COLLATE NOCASE)
    WHERE external_path IS NULL;

CREATE INDEX annotations_doc_order ON annotations(document_id, page_index, z_index, created_at);
