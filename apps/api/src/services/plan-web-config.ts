/**
 * web-81b (pentest B, vuln-0002): `webConfig.voiceMessages` / `webConfig.imageVision` are stored as false
 * when the plan does not include them. No channel reads these flags (every channel decides by the plan
 * limits), but the server must not store a feature the plan does not allow. Absent keys stay absent.
 * No imports on purpose.
 */
export const PLAN_GATED_WEB_CONFIG_FLAGS = ['voiceMessages', 'imageVision'] as const;

export function clampWebConfigToPlan(
  webConfig: unknown,
  limits: { voiceMessages: boolean; imageVision: boolean }
): unknown {
  if (!webConfig || typeof webConfig !== 'object' || Array.isArray(webConfig)) return webConfig;
  const out: Record<string, unknown> = { ...(webConfig as Record<string, unknown>) };
  for (const flag of PLAN_GATED_WEB_CONFIG_FLAGS) {
    if (flag in out && !limits[flag]) out[flag] = false;
  }
  return out;
}
