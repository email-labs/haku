CREATE TYPE "sending_connection_kind" AS ENUM('external_smtp', 'haku_relay');--> statement-breakpoint
CREATE TYPE "record_check_purpose" AS ENUM('ownership', 'mx', 'dkim');--> statement-breakpoint
CREATE TYPE "record_check_result" AS ENUM('passes', 'missing', 'mismatched', 'unknown');--> statement-breakpoint
CREATE TYPE "test_send_state" AS ENUM('queued', 'running', 'passed', 'failed', 'interrupted');--> statement-breakpoint
CREATE TYPE "sending_verification_status" AS ENUM('ready', 'missing_connection', 'settings_mismatch', 'secret_mismatch');--> statement-breakpoint
CREATE SEQUENCE "public"."outbox_flag_version" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;--> statement-breakpoint
CREATE TABLE "completed_jobs" (
	"job_id" text PRIMARY KEY,
	"instance_id" text NOT NULL,
	"outbox_version" bigint NOT NULL,
	CONSTRAINT "completed_jobs_job_id_type" CHECK ("job_id" ~ '^job_[0-7][0-9a-hjkmnp-tv-z]{25}$')
);
--> statement-breakpoint
CREATE TABLE "domain_claims" (
	"domain" text,
	"instance_id" text,
	"token" text NOT NULL UNIQUE,
	"claimed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "domain_claims_pkey" PRIMARY KEY("domain","instance_id")
);
--> statement-breakpoint
CREATE TABLE "domains" (
	"name" text PRIMARY KEY,
	"instance_id" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "instance_outbox_flags" (
	"instance_id" text PRIMARY KEY,
	"version" bigint DEFAULT nextval('outbox_flag_version') NOT NULL,
	"flagged_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "instances" (
	"id" text PRIMARY KEY,
	"storage_limit" bigint,
	"mail_account_storage_default_bytes" bigint,
	"storage_limit_billing_managed" boolean DEFAULT false NOT NULL,
	CONSTRAINT "instances_id_type" CHECK ("id" ~ '^inst_[0-7][0-9a-hjkmnp-tv-z]{25}$'),
	CONSTRAINT "instance_storage_limit_nonnegative" CHECK ("storage_limit" >= 0),
	CONSTRAINT "mail_account_storage_default_nonnegative" CHECK ("mail_account_storage_default_bytes" >= 0)
);
--> statement-breakpoint
CREATE TABLE "jobs" (
	"job_id" text PRIMARY KEY,
	"instance_id" text NOT NULL,
	"domain" text NOT NULL,
	"mail_account_id" text NOT NULL,
	"submission_id" text,
	"test_id" text,
	"outbox_version" bigint,
	"format_version" integer DEFAULT 1 NOT NULL,
	"message_object" text,
	"message_size" bigint,
	"requires_8bit_mime" boolean DEFAULT false NOT NULL,
	"haku_dkim_signed" boolean DEFAULT false NOT NULL,
	"envelope_sender" text,
	"recipients" jsonb NOT NULL,
	"pending_compute_updates" jsonb DEFAULT '[]' NOT NULL,
	"possible_handoff" jsonb,
	"checkpointed_attempt_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"due_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"claim_generation" bigint DEFAULT 0 NOT NULL,
	"claim_expires_at" timestamp with time zone,
	"claimed_by" text,
	"completed_at" timestamp with time zone,
	CONSTRAINT "jobs_job_id_type" CHECK ("job_id" ~ '^job_[0-7][0-9a-hjkmnp-tv-z]{25}$'),
	CONSTRAINT "jobs_mail_account_id_type" CHECK ("mail_account_id" ~ '^acct_[0-7][0-9a-hjkmnp-tv-z]{25}$'),
	CONSTRAINT "jobs_submission_id_type" CHECK ("submission_id" ~ '^sub_[0-7][0-9a-hjkmnp-tv-z]{25}$'),
	CONSTRAINT "jobs_checkpointed_attempt_id_type" CHECK ("checkpointed_attempt_id" ~ '^att_[0-7][0-9a-hjkmnp-tv-z]{25}$'),
	CONSTRAINT "jobs_claimed_by_type" CHECK ("claimed_by" ~ '^wkr_[0-7][0-9a-hjkmnp-tv-z]{25}$'),
	CONSTRAINT "jobs_one_source" CHECK (num_nonnulls("submission_id", "test_id") = 1),
	CONSTRAINT "jobs_claim_owner_expiry" CHECK (("claimed_by" IS NULL) = ("claim_expires_at" IS NULL)),
	CONSTRAINT "jobs_active_has_message" CHECK ("completed_at" IS NOT NULL OR ("message_object" IS NOT NULL AND "message_size" IS NOT NULL AND "envelope_sender" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "mail_account_storage_limits" (
	"instance_id" text,
	"address" text,
	"bytes" bigint NOT NULL,
	CONSTRAINT "mail_account_storage_limits_pkey" PRIMARY KEY("instance_id","address"),
	CONSTRAINT "mail_account_storage_limit_nonnegative" CHECK ("bytes" >= 0)
);
--> statement-breakpoint
CREATE TABLE "record_checks" (
	"domain" text,
	"instance_id" text,
	"purpose" "record_check_purpose" NOT NULL,
	"record_type" text,
	"record_name" text,
	"expected_value" text NOT NULL,
	"found_value" text,
	"result" "record_check_result" NOT NULL,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "record_checks_pkey" PRIMARY KEY("domain","instance_id","record_type","record_name")
);
--> statement-breakpoint
CREATE TABLE "sending_activations" (
	"domain" text,
	"instance_id" text,
	"connection_name" text NOT NULL,
	"connection_kind" "sending_connection_kind" NOT NULL,
	"connection_settings" jsonb NOT NULL,
	"credential_fingerprint" text NOT NULL,
	"credential_salt" text NOT NULL,
	"activation_generation" bigint NOT NULL,
	"activated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"verified_generation" bigint,
	"verified_status" "sending_verification_status",
	"verified_at" timestamp with time zone,
	"verified_worker_id" text,
	CONSTRAINT "sending_activations_pkey" PRIMARY KEY("domain","instance_id"),
	CONSTRAINT "sending_activations_verified_worker_id_type" CHECK ("verified_worker_id" ~ '^wkr_[0-7][0-9a-hjkmnp-tv-z]{25}$'),
	CONSTRAINT "sending_activations_positive_generation" CHECK ("activation_generation" > 0)
);
--> statement-breakpoint
CREATE TABLE "sending_catalog" (
	"singleton" boolean PRIMARY KEY DEFAULT true,
	"connections" jsonb NOT NULL,
	"assignments" jsonb NOT NULL,
	"refreshed_at" timestamp with time zone NOT NULL,
	"worker_id" text NOT NULL,
	CONSTRAINT "sending_catalog_singleton" CHECK ("singleton"),
	CONSTRAINT "sending_catalog_worker_id_type" CHECK ("worker_id" ~ '^wkr_[0-7][0-9a-hjkmnp-tv-z]{25}$')
);
--> statement-breakpoint
CREATE TABLE "test_send_results" (
	"test_id" text PRIMARY KEY,
	"domain" text NOT NULL,
	"instance_id" text NOT NULL,
	"connection_name" text NOT NULL,
	"connection_kind" "sending_connection_kind" NOT NULL,
	"connection_settings" jsonb NOT NULL,
	"credential_fingerprint" text,
	"credential_salt" text,
	"starting_activation_generation" bigint,
	"state" "test_send_state" DEFAULT 'queued'::"test_send_state" NOT NULL,
	"failed_stage" text,
	"failure_reason" text,
	"smtp_code" integer,
	"enhanced_status" text,
	"smtp_reply_summary" text,
	"activated" boolean DEFAULT false NOT NULL,
	"activation_failure_reason" text,
	"delivery_uncertain" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	CONSTRAINT "test_send_results_test_id_type" CHECK ("test_id" ~ '^test_[0-7][0-9a-hjkmnp-tv-z]{25}$')
);
--> statement-breakpoint
CREATE INDEX "completed_jobs_outbox_version" ON "completed_jobs" ("instance_id","outbox_version");--> statement-breakpoint
CREATE INDEX "instance_outbox_flags_open" ON "instance_outbox_flags" ("flagged_at") WHERE "flagged_at" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "jobs_due" ON "jobs" ("due_at") WHERE "completed_at" IS NULL;--> statement-breakpoint
CREATE INDEX "jobs_instance_claims" ON "jobs" ("instance_id","claim_expires_at") WHERE "claim_expires_at" IS NOT NULL AND "completed_at" IS NULL;--> statement-breakpoint
CREATE INDEX "jobs_claim_expiry" ON "jobs" ("claim_expires_at") WHERE "claim_expires_at" IS NOT NULL AND "completed_at" IS NULL;--> statement-breakpoint
CREATE INDEX "jobs_submission_id" ON "jobs" ("submission_id");--> statement-breakpoint
CREATE INDEX "jobs_diagnostics_prune" ON "jobs" ("completed_at") WHERE "submission_id" IS NOT NULL AND "completed_at" IS NOT NULL AND "pending_compute_updates" = '[]'::jsonb;--> statement-breakpoint
CREATE INDEX "jobs_sending_active" ON "jobs" ("created_at" DESC NULLS LAST) WHERE "submission_id" IS NOT NULL AND "completed_at" IS NULL;--> statement-breakpoint
CREATE INDEX "jobs_sending_completed" ON "jobs" ("completed_at","created_at" DESC NULLS LAST) WHERE "submission_id" IS NOT NULL AND "completed_at" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "jobs_test_id" ON "jobs" ("test_id");--> statement-breakpoint
CREATE INDEX "jobs_pending_compute_updates" ON "jobs" ((("pending_compute_updates" -> 0 ->> 'retry_at')::bigint)) WHERE "pending_compute_updates" <> '[]'::jsonb;--> statement-breakpoint
CREATE INDEX "jobs_test_objects_to_release" ON "jobs" ("completed_at") WHERE "test_id" IS NOT NULL AND "completed_at" IS NOT NULL AND "message_object" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "test_send_results_open_domain" ON "test_send_results" ("domain") WHERE "state" IN ('queued', 'running');--> statement-breakpoint
ALTER TABLE "completed_jobs" ADD CONSTRAINT "completed_jobs_instance_id_instances_id_fkey" FOREIGN KEY ("instance_id") REFERENCES "instances"("id");--> statement-breakpoint
ALTER TABLE "domain_claims" ADD CONSTRAINT "domain_claims_instance_id_instances_id_fkey" FOREIGN KEY ("instance_id") REFERENCES "instances"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "domains" ADD CONSTRAINT "domains_instance_id_instances_id_fkey" FOREIGN KEY ("instance_id") REFERENCES "instances"("id");--> statement-breakpoint
ALTER TABLE "instance_outbox_flags" ADD CONSTRAINT "instance_outbox_flags_instance_id_instances_id_fkey" FOREIGN KEY ("instance_id") REFERENCES "instances"("id");--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_instance_id_instances_id_fkey" FOREIGN KEY ("instance_id") REFERENCES "instances"("id");--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_test_id_test_send_results_test_id_fkey" FOREIGN KEY ("test_id") REFERENCES "test_send_results"("test_id");--> statement-breakpoint
ALTER TABLE "mail_account_storage_limits" ADD CONSTRAINT "mail_account_storage_limits_instance_id_instances_id_fkey" FOREIGN KEY ("instance_id") REFERENCES "instances"("id");--> statement-breakpoint
ALTER TABLE "record_checks" ADD CONSTRAINT "record_checks_ZyyYY17SaRQS_fkey" FOREIGN KEY ("domain","instance_id") REFERENCES "domain_claims"("domain","instance_id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "sending_activations" ADD CONSTRAINT "sending_activations_domain_domains_name_fkey" FOREIGN KEY ("domain") REFERENCES "domains"("name") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "sending_activations" ADD CONSTRAINT "sending_activations_instance_id_instances_id_fkey" FOREIGN KEY ("instance_id") REFERENCES "instances"("id");--> statement-breakpoint
ALTER TABLE "test_send_results" ADD CONSTRAINT "test_send_results_instance_id_instances_id_fkey" FOREIGN KEY ("instance_id") REFERENCES "instances"("id");--> statement-breakpoint
CREATE VIEW "domain_routes" AS (select "name" as "domain", "instance_id" from "domains");--> statement-breakpoint
CREATE VIEW "sending_readiness" AS (select "domain", "instance_id", "connection_name", "activation_generation", "verified_at", CASE
        WHEN "verified_generation" IS DISTINCT FROM "activation_generation"
          OR "verified_status" IS NULL THEN 'not_verified'
        ELSE "verified_status"::text
      END as "readiness" from "sending_activations");
--> statement-breakpoint
CREATE FUNCTION notify_haku_routing_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    PERFORM pg_notify('haku_routing_changed', '');
    RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER notify_haku_routing_change
AFTER INSERT OR UPDATE OR DELETE ON domains
FOR EACH ROW EXECUTE FUNCTION notify_haku_routing_change();
--> statement-breakpoint
-- Hold ownership stable through the queue, handoff or activation decision.
-- Compute and Worker can lock a Domain without permission to modify ownership.
CREATE FUNCTION public.lock_sending_domain(domain_name text) RETURNS text
  LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$ SELECT instance_id FROM public.domains WHERE name = domain_name FOR SHARE $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.lock_sending_domain(text) FROM PUBLIC;
--> statement-breakpoint
CREATE FUNCTION public.void_moved_domain_activations() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    DELETE FROM public.sending_activations WHERE domain = OLD.name;
    RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER void_moved_domain_activations
AFTER UPDATE OF instance_id ON public.domains
FOR EACH ROW WHEN (OLD.instance_id IS DISTINCT FROM NEW.instance_id)
EXECUTE FUNCTION public.void_moved_domain_activations();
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
