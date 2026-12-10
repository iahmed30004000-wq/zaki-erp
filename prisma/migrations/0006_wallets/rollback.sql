-- Undo 0006_wallets. Nothing outside these tables references them.
DROP TABLE IF EXISTS "daily_closing";
DROP TABLE IF EXISTS "wallet_transfer";
DROP TABLE IF EXISTS "wallet_opening";
DROP TABLE IF EXISTS "wallet_store_link";
DROP TABLE IF EXISTS "wallet";
DROP SEQUENCE IF EXISTS "wallet_transfer_number_seq";
DROP FUNCTION IF EXISTS wallet_doc_is_write_once();
