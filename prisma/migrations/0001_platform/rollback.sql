-- Rollback of 0001_platform. Only valid on a database that holds no real data yet (S00 ships on an empty database).
DROP TRIGGER IF EXISTS audit_log_no_update ON "audit_log";
DROP FUNCTION IF EXISTS audit_log_append_only();
DROP TABLE IF EXISTS "system_token", "saved_filter", "user_layout", "layout_preset", "secret", "setting", "audit_log",
  "session", "user_scope", "app_user", "role_permission", "role" CASCADE;
