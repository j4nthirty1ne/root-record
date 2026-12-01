-- Supabase Realtime for the live /exchange dashboard.
-- Only the MASKED exchange_feed table is exposed (read-only, anon + authenticated).
-- audit_log, outbox_event and delivery stay private: the anon key ships in the browser bundle.
-- No-op on plain Postgres (no supabase_realtime publication / anon role).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE "gateway"."exchange_feed";
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'GRANT USAGE ON SCHEMA "gateway" TO anon, authenticated';
    EXECUTE 'GRANT SELECT ON "gateway"."exchange_feed" TO anon, authenticated';
    EXECUTE 'ALTER TABLE "gateway"."exchange_feed" ENABLE ROW LEVEL SECURITY';
    EXECUTE 'CREATE POLICY exchange_feed_read ON "gateway"."exchange_feed" FOR SELECT TO anon, authenticated USING (true)';
    -- Private tables: RLS on with no policy = no access through the Data API / Realtime.
    EXECUTE 'ALTER TABLE "gateway"."audit_log" ENABLE ROW LEVEL SECURITY';
    EXECUTE 'ALTER TABLE "gateway"."outbox_event" ENABLE ROW LEVEL SECURITY';
    EXECUTE 'ALTER TABLE "gateway"."delivery" ENABLE ROW LEVEL SECURITY';
  END IF;
END $$;
