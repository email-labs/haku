CREATE TABLE "mail_account_storage_limits" (
	"instance_id" uuid,
	"address" text,
	"bytes" bigint NOT NULL,
	CONSTRAINT "mail_account_storage_limits_pkey" PRIMARY KEY("instance_id","address"),
	CONSTRAINT "mail_account_storage_limit_nonnegative" CHECK ("bytes" >= 0)
);
--> statement-breakpoint
ALTER TABLE "mail_account_storage_limits" ADD CONSTRAINT "mail_account_storage_limits_instance_id_instances_id_fkey" FOREIGN KEY ("instance_id") REFERENCES "instances"("id");