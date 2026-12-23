ALTER TABLE "skills" ADD COLUMN "injection_status" text DEFAULT 'unchecked' NOT NULL;--> statement-breakpoint
ALTER TABLE "skills" ADD COLUMN "injection_findings" jsonb DEFAULT '[]'::jsonb NOT NULL;