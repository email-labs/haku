ALTER TABLE "instances" ADD COLUMN "mail_account_storage_default_bytes" bigint;--> statement-breakpoint
ALTER TABLE "instances" ADD COLUMN "storage_limit_billing_managed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "instances" ADD CONSTRAINT "mail_account_storage_default_nonnegative" CHECK ("mail_account_storage_default_bytes" >= 0);
--> statement-breakpoint
CREATE TRIGGER notify_haku_storage_override_change
AFTER INSERT OR UPDATE OR DELETE ON "mail_account_storage_limits"
FOR EACH ROW EXECUTE FUNCTION notify_haku_routing_change();
--> statement-breakpoint
CREATE TRIGGER notify_haku_storage_defaults_change
AFTER UPDATE OF "storage_limit", "mail_account_storage_default_bytes" ON "instances"
FOR EACH ROW
WHEN (OLD.storage_limit IS DISTINCT FROM NEW.storage_limit
   OR OLD.mail_account_storage_default_bytes IS DISTINCT FROM NEW.mail_account_storage_default_bytes)
EXECUTE FUNCTION notify_haku_routing_change();
