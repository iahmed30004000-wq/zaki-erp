-- Undo 0008_partners. Nothing outside these tables references them.
DROP TABLE IF EXISTS "partner_move";
DROP TABLE IF EXISTS "partner";
DROP FUNCTION IF EXISTS partner_move_is_write_once();
