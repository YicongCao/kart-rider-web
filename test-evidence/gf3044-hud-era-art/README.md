# GF3044 HUD era art evidence

Production build under `dist/`, served by `vite preview` on port `4174` (never the
shared dev server on 5173). Chromium screenshots use the normal practice-room
entry with `village`, `cotton6`, Chinese UI, and the requested HUD era.

## Captures

- `1024x768-{early,late}-countdown-2.png`: the real F5 countdown at signal 2.
- `1024x768-{early,late}-countdown-start.png`: the real F5 start cue.
- `1024x768-{early,late}-final-lap.png`: the in-game `FINAL LAP` callout after
  the start cue cleared. The screenshot-only timer freeze is recorded in the
  adjacent meta file; runtime timing is unchanged.
- `844x390-{early,late}-countdown-{2,start}.png` and
  `844x390-{early,late}-final-lap.png`: the same states at 844x390 landscape
  with touch enabled.
- `natural-final-lap-early-1024x768.png`: real race loop after F5. The vehicle
  was placed near the authored gate with throttle held; the race loop advanced
  from lap 0 to lap 1 and emitted `last-lap` without calling `showFinalLap()`.
  Details are in the adjacent JSON.

Each meta JSON records phase, HUD era, selected source URL and capture-only
details.

## References

`references/user-countdown-2-960x720.png` and
`references/user-final-lap-960x720.png` are the supplied 960x720 screenshots.
`references/reference-finish-118.0s-960x720.png` and
`references/reference-new-record-120.5s-960x720.png` are viewport crops from
Bilibili `BV1aXfJBREz6`. They support the `FINISH` approximate classification and
the `NEW RECORD` missing classification in the asset manifest.
