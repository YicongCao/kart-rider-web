export type HudEra = "early" | "late";

export const HUD_ERA_STORAGE_KEY = "kart-rider-remake.menu-hud-era.v1";

export function isHudEra(value: unknown): value is HudEra {
  return value === "early" || value === "late";
}

// Every PNG the reference-early HUD CSS references, in one group. If any of
// them fails to load the whole HUD falls back to the GF3044 classic early set
// (no data-hud-era attribute); no half-mixed appearance.
export const HUD_EARLY_REF_ASSETS = [
  "rank_ordinals.png",
  "lap_digits.png",
  "time_digits.png",
  "kmh_label.png",
  "gauge.png",
  "lucci.png",
  "laps_label.png",
  "time_label.png",
  "best_label.png",
  "speed_num.png",
  "big_num.png",
  "n2o_solo.png",
  "n2o_label.png",
  "n2o_solo_bar.png",
  "n2o_solo_full.png",
  "n2o_solo_marker.png",
] as const;

// Every PNG the late HUD CSS references, in one group. If any of them fails
// to load the whole HUD falls back to the early asset set; no half-mixed era.
export const HUD_LATE_ASSETS = [
  "big_num.png",
  "st.png",
  "diagonal.png",
  "small_num.png",
  "digit_rank_basic.png",
  "rank_self_bg.png",
  "rank_strip_line.png",
  "rank_slot_frame.png",
  "rank_slot_fill.png",
  "laptime_line.png",
  "laptime_time.png",
  "laptime_best.png",
  "time_num.png",
  "tacho.png",
  "tacho_light.png",
  "speed_num.png",
  "n2o_solo.png",
  "n2o_solo_bar.png",
  "n2o_solo_full.png",
  "n2o_solo_marker.png",
  "countdown/3.png",
  "countdown/2.png",
  "countdown/1.png",
  "countdown/start.png",
  "callouts/finallap.png",
  "callouts/finish.png",
  "callouts/newrecord.png",
] as const;
