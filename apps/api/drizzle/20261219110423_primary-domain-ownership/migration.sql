ALTER TABLE "instances" DROP CONSTRAINT "instances_primary_domain_id_domain_claims_id_fkey";--> statement-breakpoint
ALTER TABLE "instances" ALTER COLUMN "primary_domain_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "domain_claims" ADD CONSTRAINT "domain_claims_instance_domain" UNIQUE("instance_id","id");--> statement-breakpoint
-- Deferred by hand, which Drizzle cannot declare: an Instance and its first Domain refer to each other.
ALTER TABLE "instances" ADD CONSTRAINT "instances_primary_domain" FOREIGN KEY ("id","primary_domain_id") REFERENCES "domain_claims"("instance_id","id") DEFERRABLE INITIALLY DEFERRED;