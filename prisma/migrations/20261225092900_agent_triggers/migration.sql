-- CreateTable
CREATE TABLE "AgentTrigger" (
    "id" TEXT NOT NULL,
    "agentId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "pageId" TEXT,
    "propertyId" TEXT,
    "schedule" JSONB,
    "instruction" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "nextAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AgentTrigger_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AgentExecution" (
    "id" TEXT NOT NULL,
    "agentId" TEXT NOT NULL,
    "triggerId" TEXT,
    "revision" TIMESTAMP(3) NOT NULL,
    "agentVersion" TIMESTAMP(3) NOT NULL,
    "occurrence" TEXT NOT NULL,
    "lease" TEXT,
    "threadId" TEXT,
    "event" JSONB NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'waiting',
    "failure" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "AgentExecution_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AgentTrigger_agentId_enabled_idx" ON "AgentTrigger"("agentId", "enabled");

-- CreateIndex
CREATE INDEX "AgentTrigger_enabled_kind_pageId_idx" ON "AgentTrigger"("enabled", "kind", "pageId");

-- CreateIndex
CREATE INDEX "AgentTrigger_enabled_nextAt_idx" ON "AgentTrigger"("enabled", "nextAt");

-- CreateIndex
CREATE UNIQUE INDEX "AgentExecution_occurrence_key" ON "AgentExecution"("occurrence");

-- CreateIndex
CREATE UNIQUE INDEX "AgentExecution_lease_key" ON "AgentExecution"("lease");

-- CreateIndex
CREATE UNIQUE INDEX "AgentExecution_threadId_key" ON "AgentExecution"("threadId");

-- CreateIndex
CREATE INDEX "AgentExecution_agentId_createdAt_idx" ON "AgentExecution"("agentId", "createdAt");

-- CreateIndex
CREATE INDEX "AgentExecution_state_createdAt_idx" ON "AgentExecution"("state", "createdAt");

-- CreateIndex
CREATE INDEX "AgentExecution_triggerId_idx" ON "AgentExecution"("triggerId");

-- AddForeignKey
ALTER TABLE "AgentTrigger" ADD CONSTRAINT "AgentTrigger_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "CustomAgent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgentExecution" ADD CONSTRAINT "AgentExecution_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "CustomAgent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgentExecution" ADD CONSTRAINT "AgentExecution_triggerId_fkey" FOREIGN KEY ("triggerId") REFERENCES "AgentTrigger"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgentExecution" ADD CONSTRAINT "AgentExecution_threadId_fkey" FOREIGN KEY ("threadId") REFERENCES "ChatThread"("id") ON DELETE SET NULL ON UPDATE CASCADE;

