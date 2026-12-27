-- AlterTable
ALTER TABLE "Comment" ADD COLUMN     "agent" JSONB,
ADD COLUMN     "agentMessageId" TEXT,
ADD COLUMN     "anchorRanges" JSONB,
ADD COLUMN     "propertyId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Comment_agentMessageId_key" ON "Comment"("agentMessageId");

-- AddForeignKey
ALTER TABLE "Comment" ADD CONSTRAINT "Comment_agentMessageId_fkey" FOREIGN KEY ("agentMessageId") REFERENCES "ChatMessage"("id") ON DELETE SET NULL ON UPDATE CASCADE;
