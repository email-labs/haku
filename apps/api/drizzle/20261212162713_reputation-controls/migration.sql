CREATE TYPE "operator_notification_kind" AS ENUM('approaching_threshold', 'sending_throttled', 'sending_paused', 'sending_resumed');--> statement-breakpoint
CREATE TYPE "sending_ip_pool" AS ENUM('probation_stage_1', 'probation_stage_2', 'standard', 'dedicated');--> statement-breakpoint
CREATE TYPE "sending_reputation_event_kind" AS ENUM('accepted_external', 'hard_bounce', 'spam_complaint');--> statement-breakpoint
CREATE TYPE "sending_state" AS ENUM('healthy', 'warning', 'throttled', 'paused');--> statement-breakpoint
CREATE TYPE "sending_suppression_reason" AS ENUM('hard_bounce', 'spam_complaint');--> statement-breakpoint
CREATE TABLE "instance_sending_controls" (
	"instance_id" uuid PRIMARY KEY,
	"ip_pool" "sending_ip_pool" DEFAULT 'probation_stage_1'::"sending_ip_pool" NOT NULL,
	"sending_state" "sending_state" DEFAULT 'healthy'::"sending_state" NOT NULL,
	"demoted_to_probation" boolean DEFAULT false NOT NULL,
	"pause_triggers" jsonb DEFAULT '[]' NOT NULL,
	"probation_started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"auto_pause_count" integer DEFAULT 0 NOT NULL,
	"paused_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "operator_notifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"instance_id" uuid NOT NULL,
	"kind" "operator_notification_kind" NOT NULL,
	"triggers" jsonb DEFAULT '[]' NOT NULL,
	"guidance" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"delivered_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "sending_reputation_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"instance_id" uuid NOT NULL,
	"event_kind" "sending_reputation_event_kind" NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sending_suppressions" (
	"instance_id" uuid,
	"recipient_address" text,
	"reason" "sending_suppression_reason" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sending_suppressions_pkey" PRIMARY KEY("instance_id","recipient_address")
);
--> statement-breakpoint
CREATE INDEX "operator_notifications_instance_created" ON "operator_notifications" ("instance_id","created_at");--> statement-breakpoint
CREATE INDEX "sending_reputation_events_instance_occurred" ON "sending_reputation_events" ("instance_id","occurred_at");--> statement-breakpoint
ALTER TABLE "instance_sending_controls" ADD CONSTRAINT "instance_sending_controls_instance_id_instances_id_fkey" FOREIGN KEY ("instance_id") REFERENCES "instances"("id");--> statement-breakpoint
ALTER TABLE "operator_notifications" ADD CONSTRAINT "operator_notifications_instance_id_instances_id_fkey" FOREIGN KEY ("instance_id") REFERENCES "instances"("id");--> statement-breakpoint
ALTER TABLE "sending_reputation_events" ADD CONSTRAINT "sending_reputation_events_instance_id_instances_id_fkey" FOREIGN KEY ("instance_id") REFERENCES "instances"("id");--> statement-breakpoint
ALTER TABLE "sending_suppressions" ADD CONSTRAINT "sending_suppressions_instance_id_instances_id_fkey" FOREIGN KEY ("instance_id") REFERENCES "instances"("id");