-- AlterTable
ALTER TABLE "AgentProfile" ADD COLUMN     "meetingPageId" TEXT;

-- CreateTable
CREATE TABLE "PageKnowledge" (
    "pageId" TEXT NOT NULL,
    "wiki" BOOLEAN NOT NULL DEFAULT false,
    "verifiedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "remindedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PageKnowledge_pkey" PRIMARY KEY ("pageId")
);

-- CreateIndex
CREATE INDEX "PageKnowledge_remindedAt_expiresAt_idx" ON "PageKnowledge"("remindedAt", "expiresAt");

-- CreateIndex
CREATE INDEX "AgentProfile_meetingPageId_idx" ON "AgentProfile"("meetingPageId");

-- AddForeignKey
ALTER TABLE "AgentProfile" ADD CONSTRAINT "AgentProfile_meetingPageId_fkey" FOREIGN KEY ("meetingPageId") REFERENCES "Page"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PageKnowledge" ADD CONSTRAINT "PageKnowledge_pageId_fkey" FOREIGN KEY ("pageId") REFERENCES "Page"("id") ON DELETE CASCADE ON UPDATE CASCADE;

