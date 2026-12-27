-- CreateTable
CREATE TABLE "CommentAnchorMove" (
    "id" SERIAL NOT NULL,
    "commentId" TEXT NOT NULL,
    "changeId" TEXT,
    "spans" JSONB NOT NULL,

    CONSTRAINT "CommentAnchorMove_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CommentAnchorMove_commentId_id_idx" ON "CommentAnchorMove"("commentId", "id");

-- CreateIndex
CREATE INDEX "CommentAnchorMove_changeId_idx" ON "CommentAnchorMove"("changeId");

-- AddForeignKey
ALTER TABLE "CommentAnchorMove" ADD CONSTRAINT "CommentAnchorMove_commentId_fkey" FOREIGN KEY ("commentId") REFERENCES "Comment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommentAnchorMove" ADD CONSTRAINT "CommentAnchorMove_changeId_fkey" FOREIGN KEY ("changeId") REFERENCES "AgentChange"("id") ON DELETE SET NULL ON UPDATE CASCADE;
