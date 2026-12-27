-- Existing and imported workspaces must stay out of first-run setup.
ALTER TABLE "Workspace" ADD COLUMN "localGuideStep" TEXT;
