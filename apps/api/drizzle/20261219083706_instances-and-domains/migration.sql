ALTER TABLE "deployment_settings" ADD COLUMN "default_storage_quotas_configured" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "deployment_settings" ADD COLUMN "default_instance_storage_limit_bytes" bigint;--> statement-breakpoint
ALTER TABLE "deployment_settings" ADD COLUMN "default_mail_account_storage_default_bytes" bigint;--> statement-breakpoint
ALTER TABLE "domain_claims" ADD COLUMN "id" text NOT NULL;--> statement-breakpoint
ALTER TABLE "instances" ADD COLUMN "organization_id" text NOT NULL;--> statement-breakpoint
ALTER TABLE "instances" ADD COLUMN "primary_domain_id" text;--> statement-breakpoint
ALTER TABLE "domain_claims" ADD CONSTRAINT "domain_claims_id_key" UNIQUE("id");--> statement-breakpoint
CREATE INDEX "instances_organization" ON "instances" ("organization_id");--> statement-breakpoint
ALTER TABLE "instances" ADD CONSTRAINT "instances_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id");--> statement-breakpoint
ALTER TABLE "instances" ADD CONSTRAINT "instances_primary_domain_id_domain_claims_id_fkey" FOREIGN KEY ("primary_domain_id") REFERENCES "domain_claims"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "deployment_settings" ADD CONSTRAINT "deployment_settings_default_instance_storage_nonnegative" CHECK ("default_instance_storage_limit_bytes" >= 0);--> statement-breakpoint
ALTER TABLE "deployment_settings" ADD CONSTRAINT "deployment_settings_default_mail_account_storage_nonnegative" CHECK ("default_mail_account_storage_default_bytes" >= 0);--> statement-breakpoint
ALTER TABLE "deployment_settings" ADD CONSTRAINT "deployment_settings_default_storage_quotas_consistent" CHECK ("default_storage_quotas_configured" OR ("default_instance_storage_limit_bytes" IS NULL AND "default_mail_account_storage_default_bytes" IS NULL));--> statement-breakpoint
ALTER TABLE "domain_claims" ADD CONSTRAINT "domain_claims_id_type" CHECK ("id" ~ '^dom_[0-7][0-9a-hjkmnp-tv-z]{25}$');