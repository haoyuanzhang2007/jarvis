-- AlterTable
ALTER TABLE "ChatThread" ADD COLUMN "agentId" TEXT;

-- CreateTable
CREATE TABLE "CustomAgent" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "icon" TEXT NOT NULL,
    "instructions" TEXT NOT NULL,
    "pageIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "skillIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "model" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CustomAgent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChatMarker" (
    "threadId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "archivedAt" TIMESTAMP(3),
    "unread" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "ChatMarker_pkey" PRIMARY KEY ("threadId","userId")
);

-- CreateIndex
CREATE INDEX "CustomAgent_workspaceId_userId_updatedAt_idx" ON "CustomAgent"("workspaceId", "userId", "updatedAt");

-- CreateIndex
CREATE INDEX "ChatMarker_userId_archivedAt_idx" ON "ChatMarker"("userId", "archivedAt");

-- CreateIndex
CREATE INDEX "ChatThread_agentId_idx" ON "ChatThread"("agentId");

-- AddForeignKey
ALTER TABLE "CustomAgent" ADD CONSTRAINT "CustomAgent_workspaceId_userId_fkey" FOREIGN KEY ("workspaceId", "userId") REFERENCES "WorkspaceMember"("workspaceId", "userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatThread" ADD CONSTRAINT "ChatThread_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "CustomAgent"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatMarker" ADD CONSTRAINT "ChatMarker_threadId_fkey" FOREIGN KEY ("threadId") REFERENCES "ChatThread"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatMarker" ADD CONSTRAINT "ChatMarker_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
