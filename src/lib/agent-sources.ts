/** A turn can narrow what Codex may use. This never grants access to a
 * workspace or an OS file, which require independent server checks. */
export type AgentSources = {
  workspace: boolean;
  followPage: boolean;
  files: boolean;
  /** Explicit consent for just this message. Missing on older conversations. */
  web?: boolean;
};

export const ALL_SOURCES: AgentSources = {
  workspace: true,
  followPage: true,
  files: true,
};

export function agentSources(value: unknown): AgentSources | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { workspace, followPage, files, web } = value as Record<string, unknown>;
  if (
    typeof workspace !== "boolean" ||
    typeof followPage !== "boolean" ||
    typeof files !== "boolean" ||
    (web !== undefined && typeof web !== "boolean")
  )
    return null;
  return { workspace, followPage, files, ...(web === true ? { web } : {}) };
}
