-- AlterTable
ALTER TABLE "CustomAgent" ADD COLUMN     "useMemories" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "AgentMemoryPolicy" (
    "workspaceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "personal" BOOLEAN NOT NULL DEFAULT true,
    "custom" BOOLEAN NOT NULL DEFAULT true,
    "version" TEXT NOT NULL,

    CONSTRAINT "AgentMemoryPolicy_pkey" PRIMARY KEY ("workspaceId","userId")
);

-- CreateTable
CREATE TABLE "AgentMemory" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "agentId" TEXT,
    "threadId" TEXT,
    "category" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "digest" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AgentMemory_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AgentMemory_workspaceId_userId_agentId_updatedAt_idx" ON "AgentMemory"("workspaceId", "userId", "agentId", "updatedAt");

-- CreateIndex
CREATE INDEX "AgentMemory_agentId_idx" ON "AgentMemory"("agentId");

-- CreateIndex
CREATE INDEX "AgentMemory_threadId_idx" ON "AgentMemory"("threadId");

-- CreateIndex
CREATE UNIQUE INDEX "AgentMemory_workspaceId_userId_digest_key" ON "AgentMemory"("workspaceId", "userId", "digest");

-- AddForeignKey
ALTER TABLE "AgentMemoryPolicy" ADD CONSTRAINT "AgentMemoryPolicy_workspaceId_userId_fkey" FOREIGN KEY ("workspaceId", "userId") REFERENCES "WorkspaceMember"("workspaceId", "userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgentMemory" ADD CONSTRAINT "AgentMemory_workspaceId_userId_fkey" FOREIGN KEY ("workspaceId", "userId") REFERENCES "WorkspaceMember"("workspaceId", "userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgentMemory" ADD CONSTRAINT "AgentMemory_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "CustomAgent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgentMemory" ADD CONSTRAINT "AgentMemory_threadId_fkey" FOREIGN KEY ("threadId") REFERENCES "ChatThread"("id") ON DELETE SET NULL ON UPDATE CASCADE;

