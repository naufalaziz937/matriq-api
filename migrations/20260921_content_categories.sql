CREATE TABLE IF NOT EXISTS content_categories (
  id SERIAL PRIMARY KEY,
  subtest VARCHAR(3) NOT NULL,
  name VARCHAR(100) NOT NULL,
  UNIQUE (subtest, name)
);

ALTER TABLE materials ADD COLUMN IF NOT EXISTS category_id INTEGER REFERENCES content_categories(id);
ALTER TABLE questions ADD COLUMN IF NOT EXISTS category_id INTEGER REFERENCES content_categories(id);
CREATE INDEX IF NOT EXISTS materials_category_id_idx ON materials(category_id);
CREATE INDEX IF NOT EXISTS questions_category_id_idx ON questions(category_id);
