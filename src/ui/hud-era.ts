export type HudEra = "early" | "late";

export const DEFAULT_HUD_ERA: HudEra = "late";
export const HUD_ERA_STORAGE_KEY = "kart-rider-remake.menu-hud-era.v1";

export function isHudEra(value: unknown): value is HudEra {
  return value === "early" || value === "late";
}

export function readHudEra(): HudEra {
  try {
    const saved = localStorage.getItem(HUD_ERA_STORAGE_KEY);
    return isHudEra(saved) ? saved : DEFAULT_HUD_ERA;
  } catch {
    return DEFAULT_HUD_ERA;
  }
}

export const HUD_EARLY_ASSETS = [
  "rank_ordinals.png", "lap_digits.png", "time_label.png", "laps_label.png", "best_label.png",
  "grid/1.png", "grid/2.png", "grid/3.png", "grid/start.png",
] as const;
