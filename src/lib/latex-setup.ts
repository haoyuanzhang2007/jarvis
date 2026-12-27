export type TexInstallMode = "common" | "full";
export type TexSetupAction = "status" | "cancel" | TexInstallMode;
export type SetupError =
  "engine" | "disk" | "download" | "version" | "setup" | "connection";

export type TexSetupStatus = {
  engine: boolean;
  ready: boolean;
  full: boolean;
  progress?: { mode: TexInstallMode; stage: string; percent: number };
  error?: SetupError;
  cancelled?: boolean;
};

export function validSetupRequest(
  value: unknown,
): value is { action: TexSetupAction } {
  return (
    typeof value === "object" &&
    value !== null &&
    Object.keys(value).length === 1 &&
    "action" in value &&
    (value.action === "status" ||
      value.action === "common" ||
      value.action === "full" ||
      value.action === "cancel")
  );
}
