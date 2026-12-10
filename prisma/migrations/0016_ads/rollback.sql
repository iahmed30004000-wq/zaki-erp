-- Rollback of 0016_ads (run by hand; never in CI).
DROP TABLE IF EXISTS "ad_commission_share";
DROP TABLE IF EXISTS "ad_account_link";
DROP TABLE IF EXISTS "ad_campaign_map";
DROP TABLE IF EXISTS "ad_top_up";
DROP TABLE IF EXISTS "ad_spend_day";
