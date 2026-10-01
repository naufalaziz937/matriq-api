-- MatrIQ uses application JWTs and performs every database operation through the
-- Express/Sequelize backend. Application user IDs are integers and do not map to
-- Supabase auth.uid(), so direct anon/authenticated PostgREST access is denied.
-- The trusted backend database owner/service role continues to enforce the
-- existing server-side authorization and bypasses RLS by design.
DO $migration$
DECLARE
  table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'achievements','app_settings','content_categories','kampus_ptn','kota_kab',
    'material_categories','material_subtests','materials','notifications',
    'practice_answers','practice_sessions','prodi','provinsi','questions',
    'report_exports','study_plans','study_progress','tryout_recap','tutor_profiles',
    'user_achievements','user_material_progress','user_profiles','user_targets','users'
  ]
  LOOP
    IF to_regclass('public.' || table_name) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
    END IF;
  END LOOP;
END
$migration$;

-- No permissive policies are created intentionally. Browser clients use the API,
-- and the API performs ownership/role checks before using its trusted DB role.
