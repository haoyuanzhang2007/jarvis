ALTER TABLE "PageSuggestionSession" ADD COLUMN "tracking" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "Comment" ADD COLUMN "suggestion" JSONB;
