CREATE TYPE "record_check_purpose" AS ENUM('ownership', 'mx', 'dkim');--> statement-breakpoint
ALTER TABLE "record_checks" ADD COLUMN "purpose" "record_check_purpose";--> statement-breakpoint
UPDATE "record_checks"
SET "purpose" = CASE
  WHEN "record_type" = 'MX' THEN 'mx'
  WHEN "record_type" = 'TXT' AND "record_name" = '_haku.' || "domain" THEN 'ownership'
  ELSE 'dkim'
END::"record_check_purpose";--> statement-breakpoint
ALTER TABLE "record_checks" ALTER COLUMN "purpose" SET NOT NULL;
