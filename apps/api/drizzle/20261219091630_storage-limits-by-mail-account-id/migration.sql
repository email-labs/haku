ALTER TABLE "mail_account_storage_limits" DROP CONSTRAINT "mail_account_storage_limits_instance_id_instances_id_fkey";--> statement-breakpoint
ALTER TABLE "mail_account_storage_limits" ADD COLUMN "mail_account_id" text;--> statement-breakpoint
UPDATE "mail_account_storage_limits" AS limits
SET "mail_account_id" = accounts."id"
FROM "mail_accounts" AS accounts
WHERE accounts."instance_id" = limits."instance_id" AND accounts."address" = limits."address";--> statement-breakpoint
DELETE FROM "mail_account_storage_limits" WHERE "mail_account_id" IS NULL;--> statement-breakpoint
ALTER TABLE "mail_account_storage_limits" DROP COLUMN "instance_id";--> statement-breakpoint
ALTER TABLE "mail_account_storage_limits" DROP COLUMN "address";--> statement-breakpoint
ALTER TABLE "mail_account_storage_limits" ADD PRIMARY KEY ("mail_account_id");--> statement-breakpoint
ALTER TABLE "mail_account_storage_limits" ADD CONSTRAINT "mail_account_storage_limits_BTqrfjwZsN4Z_fkey" FOREIGN KEY ("mail_account_id") REFERENCES "mail_accounts"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "mail_account_storage_limits" ADD CONSTRAINT "mail_account_storage_limits_mail_account_id_type" CHECK ("mail_account_id" ~ '^acct_[0-7][0-9a-hjkmnp-tv-z]{25}$');