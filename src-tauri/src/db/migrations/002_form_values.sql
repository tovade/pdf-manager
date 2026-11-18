-- Values the user entered into a PDF's form fields. The original PDF is never modified;
-- export draws these into the copy. `data` is JSON: { fieldName, value, widgets }.
CREATE TABLE form_values (
    document_id  TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    field_name   TEXT NOT NULL,
    data         TEXT NOT NULL,
    updated_at   INTEGER NOT NULL,
    PRIMARY KEY (document_id, field_name)
);
