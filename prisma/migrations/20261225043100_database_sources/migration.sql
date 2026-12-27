-- CreateTable
CREATE TABLE "DatabaseSource" (
    "hostId" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DatabaseSource_pkey" PRIMARY KEY ("hostId","sourceId")
);

-- CreateIndex
CREATE INDEX "DatabaseSource_sourceId_idx" ON "DatabaseSource"("sourceId");

-- AddForeignKey
ALTER TABLE "DatabaseSource" ADD CONSTRAINT "DatabaseSource_hostId_fkey" FOREIGN KEY ("hostId") REFERENCES "Page"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DatabaseSource" ADD CONSTRAINT "DatabaseSource_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "Page"("id") ON DELETE CASCADE ON UPDATE CASCADE;
