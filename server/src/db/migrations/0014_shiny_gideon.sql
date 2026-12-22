ALTER TABLE "conventions" ALTER COLUMN "evidence_path" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "conventions" ALTER COLUMN "evidence_snippet" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "conventions" ALTER COLUMN "confidence" SET NOT NULL;--> statement-breakpoint
CREATE INDEX "conventions_repo_ws_idx" ON "conventions" USING btree ("repo_id","workspace_id");--> statement-breakpoint
ALTER TABLE "conventions" ADD CONSTRAINT "conventions_status_check" CHECK ("conventions"."status" in ('pending', 'accepted', 'rejected'));--> statement-breakpoint
ALTER TABLE "conventions" ADD CONSTRAINT "conventions_confidence_check" CHECK ("conventions"."confidence" between 0 and 1);--> statement-breakpoint
ALTER TABLE "conventions" ADD CONSTRAINT "conventions_lines_check" CHECK ("conventions"."evidence_start_line" >= 1 and "conventions"."evidence_end_line" >= "conventions"."evidence_start_line");