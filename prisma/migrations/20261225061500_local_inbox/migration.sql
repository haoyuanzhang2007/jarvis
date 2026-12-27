ALTER TABLE "Notification" ADD COLUMN "archivedAt" TIMESTAMP(3);

CREATE INDEX "Notification_userId_archivedAt_createdAt_idx"
  ON "Notification"("userId", "archivedAt", "createdAt");

CREATE TABLE "PageReminder" (
  "pageId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "token" TEXT NOT NULL,
  "dueAt" TIMESTAMP(3) NOT NULL,
  "deliveredAt" TIMESTAMP(3),
  CONSTRAINT "PageReminder_pkey" PRIMARY KEY ("pageId", "userId", "token"),
  CONSTRAINT "PageReminder_pageId_fkey" FOREIGN KEY ("pageId") REFERENCES "Page"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "PageReminder_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "PageReminder_userId_deliveredAt_dueAt_idx"
  ON "PageReminder"("userId", "deliveredAt", "dueAt");
