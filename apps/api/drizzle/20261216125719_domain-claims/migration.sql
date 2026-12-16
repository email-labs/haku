CREATE TYPE "record_check_result" AS ENUM('passes', 'missing', 'mismatched', 'unknown');--> statement-breakpoint
CREATE TABLE "domain_claims" (
	"domain" text,
	"instance_id" uuid,
	"token" text NOT NULL UNIQUE,
	"claimed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "domain_claims_pkey" PRIMARY KEY("domain","instance_id")
);
--> statement-breakpoint
CREATE TABLE "record_checks" (
	"domain" text,
	"instance_id" uuid,
	"record_type" text,
	"record_name" text,
	"expected_value" text NOT NULL,
	"found_value" text,
	"result" "record_check_result" NOT NULL,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "record_checks_pkey" PRIMARY KEY("domain","instance_id","record_type","record_name")
);
--> statement-breakpoint
ALTER TABLE "domain_claims" ADD CONSTRAINT "domain_claims_instance_id_instances_id_fkey" FOREIGN KEY ("instance_id") REFERENCES "instances"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "record_checks" ADD CONSTRAINT "record_checks_ZyyYY17SaRQS_fkey" FOREIGN KEY ("domain","instance_id") REFERENCES "domain_claims"("domain","instance_id") ON DELETE CASCADE;