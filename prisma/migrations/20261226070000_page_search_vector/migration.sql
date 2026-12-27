-- Ranking a common word used to parse every matching document again.
-- Let PostgreSQL update the positional vector with the source text so
-- exact, prefix, and ranked searches can share the same representation.
BEGIN;

DROP INDEX IF EXISTS "Page_searchText_idx";

ALTER TABLE "Page" ADD COLUMN "searchVector" tsvector
  GENERATED ALWAYS AS (to_tsvector('english', coalesce("searchText", "title"))) STORED;

CREATE INDEX "Page_searchVector_idx" ON "Page" USING GIN ("searchVector");

COMMIT;
