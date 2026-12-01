ALTER TABLE accounts ADD COLUMN job_title TEXT;
--> statement-breakpoint
ALTER TABLE accounts ADD COLUMN public_preview INTEGER NOT NULL DEFAULT 0;
