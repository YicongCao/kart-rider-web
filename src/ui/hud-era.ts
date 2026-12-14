export type HudEra = "early" | "late";

export const HUD_ERA_STORAGE_KEY = "kart-rider-remake.menu-hud-era.v1";

export function isHudEra(value: unknown): value is HudEra {
  return value === "early" || value === "late";
}

export const HUD_EARLY_ASSETS = [
  "rank_ordinals.png", "lap_digits.png", "time_label.png", "laps_label.png", "best_label.png",
  "kmh_label.png", "n2o_label.png", "start.png", "finallap.png", "finish.png",
] as const;
