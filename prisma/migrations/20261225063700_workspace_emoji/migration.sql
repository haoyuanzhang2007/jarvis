CREATE TABLE "WorkspaceEmoji" (
  "workspaceId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "src" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "WorkspaceEmoji_pkey" PRIMARY KEY ("workspaceId","name"),
  CONSTRAINT "WorkspaceEmoji_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "WorkspaceEmoji_workspaceId_src_idx" ON "WorkspaceEmoji"("workspaceId","src");
