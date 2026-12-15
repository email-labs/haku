ALTER TABLE "instances" ADD COLUMN "storage_limit" bigint;--> statement-breakpoint
ALTER TABLE "instances" ADD CONSTRAINT "instance_storage_limit_nonnegative" CHECK ("storage_limit" >= 0);