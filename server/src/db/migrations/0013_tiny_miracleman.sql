ALTER TABLE "repos" ADD COLUMN "conventions_scanned_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "repos" ADD COLUMN "conventions_sample_count" integer;--> statement-breakpoint
ALTER TABLE "conventions" ADD COLUMN "evidence_start_line" integer NOT NULL;--> statement-breakpoint
ALTER TABLE "conventions" ADD COLUMN "evidence_end_line" integer NOT NULL;--> statement-breakpoint
ALTER TABLE "conventions" ADD COLUMN "category" text NOT NULL;--> statement-breakpoint
ALTER TABLE "conventions" ADD COLUMN "status" text DEFAULT 'pending' NOT NULL;--> statement-breakpoint
ALTER TABLE "conventions" DROP COLUMN "accepted";