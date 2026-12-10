-- Rollback of 0004_links. Only valid while nothing refers to these tables (S03 ships before any step reads them).
DROP TABLE IF EXISTS "registry_snapshot", "store_mirror", "outbox", "cursor", "inbox", "system_link" CASCADE;
DROP FUNCTION IF EXISTS inbox_content_is_final() CASCADE;
