-- CreateTable
CREATE TABLE "MemberTasks" (
    "workspaceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "revision" TEXT NOT NULL,
    "sources" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MemberTasks_pkey" PRIMARY KEY ("workspaceId","userId")
);

-- AddForeignKey
ALTER TABLE "MemberTasks" ADD CONSTRAINT "MemberTasks_workspaceId_userId_fkey" FOREIGN KEY ("workspaceId", "userId") REFERENCES "WorkspaceMember"("workspaceId", "userId") ON DELETE CASCADE ON UPDATE CASCADE;

