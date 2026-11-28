ALTER TABLE "jobs" ADD COLUMN "channel" varchar(32);--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "resume_file" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "posted_date" date;