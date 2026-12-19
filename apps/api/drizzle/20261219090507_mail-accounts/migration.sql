CREATE TABLE "mail_accounts" (
	"id" text PRIMARY KEY,
	"instance_id" text NOT NULL,
	"address" text NOT NULL,
	"domain" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mail_accounts_id_type" CHECK ("id" ~ '^acct_[0-7][0-9a-hjkmnp-tv-z]{25}$')
);
--> statement-breakpoint
CREATE UNIQUE INDEX "mail_accounts_instance_address" ON "mail_accounts" ("instance_id","address");--> statement-breakpoint
CREATE INDEX "mail_accounts_instance_domain" ON "mail_accounts" ("instance_id","domain");--> statement-breakpoint
ALTER TABLE "mail_accounts" ADD CONSTRAINT "mail_accounts_instance_id_instances_id_fkey" FOREIGN KEY ("instance_id") REFERENCES "instances"("id") ON DELETE CASCADE;