import { CODEX_DEFAULT_MODEL, type CodexModel } from "./codex-model";
import { availablePolicy, defaultPolicy, suggestLevels, type RoutingPolicy } from "./codex-routing";

// Suggest only a policy that the signed-in account can actually run.
// Never silently promote the default to a more expensive effort.
export function guidePolicy(models: CodexModel[]): RoutingPolicy | null {
  const light = models.filter((m) => m.efforts.includes("low"));
  const preferred = light.find((m) => m.id === CODEX_DEFAULT_MODEL) ?? light[0];
  if (!preferred) return null;
  const levels = suggestLevels(light, preferred.id);
  if (!levels) return null;
  const policy = { ...defaultPolicy(preferred.id), levels };
  return availablePolicy(policy, models) ? policy : null;
}
