CREATE TABLE IF NOT EXISTS material_subtests (
  material_id INTEGER NOT NULL REFERENCES materials(id) ON DELETE CASCADE,
  subtest VARCHAR(3) NOT NULL,
  PRIMARY KEY (material_id, subtest)
);
CREATE TABLE IF NOT EXISTS material_categories (
  material_id INTEGER NOT NULL REFERENCES materials(id) ON DELETE CASCADE,
  category_id INTEGER NOT NULL REFERENCES content_categories(id) ON DELETE CASCADE,
  PRIMARY KEY (material_id, category_id)
);
INSERT INTO material_subtests(material_id,subtest)
SELECT id,subtest::text FROM materials ON CONFLICT DO NOTHING;
INSERT INTO material_categories(material_id,category_id)
SELECT id,category_id FROM materials WHERE category_id IS NOT NULL ON CONFLICT DO NOTHING;
CREATE INDEX IF NOT EXISTS material_subtests_subtest_idx ON material_subtests(subtest);
CREATE INDEX IF NOT EXISTS material_categories_category_idx ON material_categories(category_id);
