ALTER TABLE "message" ADD COLUMN "sticker" text;--> statement-breakpoint
ALTER TABLE "project" ADD COLUMN "shape" text DEFAULT 'round' NOT NULL;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "avatar" text;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "banner" text DEFAULT 'day' NOT NULL;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "job_title" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "about" text DEFAULT '' NOT NULL;