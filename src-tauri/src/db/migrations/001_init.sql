CREATE TABLE categories (
    id          TEXT PRIMARY KEY NOT NULL,
    name        TEXT NOT NULL,
    color       TEXT,
    icon        TEXT,
    sort_order  INTEGER NOT NULL,
    created_at  INTEGER NOT NULL
);

CREATE TABLE documents (
    id                  TEXT PRIMARY KEY NOT NULL,
    display_name        TEXT NOT NULL,
    -- File name inside <appData>/library, always "<display_name>.pdf".
    file_name           TEXT NOT NULL,
    -- Unicode-lowercased NFC file name: case-insensitive uniqueness on every OS.
    name_key            TEXT NOT NULL UNIQUE,
    hash                TEXT NOT NULL UNIQUE,
    page_count          INTEGER NOT NULL,
    category_id         TEXT REFERENCES categories(id) ON DELETE SET NULL,
    size_bytes          INTEGER NOT NULL,
    parent_document_id  TEXT REFERENCES documents(id) ON DELETE SET NULL,
    created_at          INTEGER NOT NULL,
    updated_at          INTEGER NOT NULL
);
CREATE INDEX documents_category ON documents(category_id);

CREATE TABLE annotations (
    id           TEXT PRIMARY KEY NOT NULL,
    document_id  TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    page_index   INTEGER NOT NULL,
    kind         TEXT NOT NULL,
    z_index      INTEGER NOT NULL DEFAULT 0,
    payload      TEXT NOT NULL,
    created_at   INTEGER NOT NULL,
    updated_at   INTEGER NOT NULL
);
CREATE INDEX annotations_doc_page ON annotations(document_id, page_index);
