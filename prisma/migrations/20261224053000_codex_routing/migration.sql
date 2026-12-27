-- Existing Codex workspaces retain their previous model at Light.
ALTER TABLE "AiProviderConfig" ADD COLUMN "codexRouting" JSONB;
