-- CreateTable
CREATE TABLE "FormResponse" (
    "pageId" TEXT NOT NULL,
    "viewId" TEXT,
    "anonymous" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "FormResponse_pkey" PRIMARY KEY ("pageId")
);

-- CreateIndex
CREATE INDEX "FormResponse_viewId_idx" ON "FormResponse"("viewId");

-- AddForeignKey
ALTER TABLE "FormResponse" ADD CONSTRAINT "FormResponse_pageId_fkey" FOREIGN KEY ("pageId") REFERENCES "Page"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FormResponse" ADD CONSTRAINT "FormResponse_viewId_fkey" FOREIGN KEY ("viewId") REFERENCES "DatabaseView"("id") ON DELETE SET NULL ON UPDATE CASCADE;
