-- CreateTable
CREATE TABLE "AgentChange" (
    "id" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "step" INTEGER NOT NULL,
    "tool" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "pageId" TEXT,
    "patches" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "undoneAt" TIMESTAMP(3),

    CONSTRAINT "AgentChange_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AgentChange_messageId_step_key" ON "AgentChange"("messageId", "step");

-- AddForeignKey
ALTER TABLE "AgentChange" ADD CONSTRAINT "AgentChange_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "ChatMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

