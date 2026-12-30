-- Derived, local retrieval data. Never becomes a property or part of Page.content.
CREATE TABLE "ShelfSearchIndex" (
  "pageId" text PRIMARY KEY REFERENCES "Page"(id) ON UPDATE CASCADE ON DELETE CASCADE,
  summary text NOT NULL CHECK (length(summary) BETWEEN 1 AND 320)
);

-- Invalidate edits from the editor, sync and other writers too. Toggling
-- a star or changing a topic should not evict the synopsis.
CREATE FUNCTION jarvis_drop_shelf_summary() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM "ShelfSearchIndex" WHERE "pageId" = NEW.id;
  RETURN NEW;
END $$;

CREATE TRIGGER jarvis_shelf_edit
AFTER UPDATE OF "searchText", title, "parentId", "workspaceId" ON "Page"
FOR EACH ROW WHEN (OLD."parentId" IS NOT NULL AND (
  OLD."searchText" IS DISTINCT FROM NEW."searchText" OR OLD.title IS DISTINCT FROM NEW.title OR
  OLD."parentId" IS DISTINCT FROM NEW."parentId" OR OLD."workspaceId" IS DISTINCT FROM NEW."workspaceId"
)) EXECUTE FUNCTION jarvis_drop_shelf_summary();
