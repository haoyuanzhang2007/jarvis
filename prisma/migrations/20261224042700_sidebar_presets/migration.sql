-- CreateTable
CREATE TABLE "WorkspaceSidebar" (
    "workspaceId" TEXT NOT NULL,
    "revision" TEXT NOT NULL,
    "presets" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkspaceSidebar_pkey" PRIMARY KEY ("workspaceId")
);

-- CreateTable
CREATE TABLE "MemberSidebar" (
    "workspaceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "revision" TEXT NOT NULL,
    "layout" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MemberSidebar_pkey" PRIMARY KEY ("workspaceId","userId")
);

-- AddForeignKey
ALTER TABLE "WorkspaceSidebar" ADD CONSTRAINT "WorkspaceSidebar_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MemberSidebar" ADD CONSTRAINT "MemberSidebar_workspaceId_userId_fkey" FOREIGN KEY ("workspaceId", "userId") REFERENCES "WorkspaceMember"("workspaceId", "userId") ON DELETE CASCADE ON UPDATE CASCADE;
