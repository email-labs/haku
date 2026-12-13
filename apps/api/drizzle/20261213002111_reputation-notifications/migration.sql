ALTER TYPE "operator_notification_kind" RENAME TO "reputation_notification_kind";--> statement-breakpoint
ALTER TABLE "operator_notifications" RENAME TO "reputation_notifications";--> statement-breakpoint
ALTER INDEX "operator_notifications_instance_created" RENAME TO "reputation_notifications_instance_created";--> statement-breakpoint
ALTER TABLE "reputation_notifications" RENAME CONSTRAINT "operator_notifications_pkey" TO "reputation_notifications_pkey";--> statement-breakpoint
ALTER TABLE "reputation_notifications" RENAME CONSTRAINT "operator_notifications_instance_id_instances_id_fkey" TO "reputation_notifications_instance_id_instances_id_fkey";
