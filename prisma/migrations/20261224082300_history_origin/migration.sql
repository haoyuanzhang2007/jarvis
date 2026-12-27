ALTER TABLE "PageVersion" ADD COLUMN "origin" JSONB;

CREATE INDEX "PageVersion_pageId_createdAt_id_idx" ON "PageVersion"("pageId", "createdAt", "id");
CREATE INDEX "AgentChange_pageId_createdAt_id_idx" ON "AgentChange"("pageId", "createdAt", "id");
