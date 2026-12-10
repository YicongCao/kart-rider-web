# GF3044 wall collision WASM core

This directory validates the pure response path of `0xA3C250`, the
`0x996930` triangle-vs-AABB SAT and the `0x968AA0` first-hit pick loop.
The kernel is in `wasm-src/gf3044_collision.c`; the flat ABI is in
`wasm-src/gf3044_collision_abi.h`.

`0xA3CF80` is not a second copy of `0xA3C250`: it walks a different
container (`0xA43480`/`0xA43460`/`0x9557E0`/`0x9CE8F0`) for the
dynamic-object pass and has its own iterator, contact and event seams. It is
not claimed by this oracle yet.

## Evidence correction

`0x968AA0` fills two vectors in the pick result. `0xA3C250` consumes
`result+0x0c` at `0xA3C3B3`; `0x968AA0` copies that slot from triangle record
`+0x28`. The response equations only make sense for this slot as the plane
normal. The candidate survey's "result vector 0 = centroid" wording refers
to the separately computed `result+0x00` vector, not the response input.
The ABI therefore carries both `centroid_*` (trace parity) and `normal_*`
(response input).

`0xAEC` / native out+4 are written by `0x660720`, which computes the dot
product and then calls `0x660B20` (double `sqrt`). The field is a penetration
length, not a squared length.

The `pos_*` field names are legacy. They carry native kart `+0xc0..c8`, which
`0xA34B40` integrates as velocity (`velocity += +0xb10`); `+0x90` is the
world position used as the pick ray origin. The response therefore rewrites
the velocity vector, and the "0.7 push" is a restitution-style reflection of
the normal velocity component. The native function never writes `+0x90`.
Wall depth for position correction still comes from the TS collision mesh.

## Covered native path

- `0xA3C3B3..0xA3C5D9`: side test, deep-wall velocity response, `+0xcc/+0xd0`
  tangent damping, `+0xaec` penetration.
- `0xA3C5DE..0xA3C77D`: shallow event dispatch/count/cooldown and
  `+0xaac *= +0x824` gauge scaling.
- `0xA3C8D6..0xA3CC21`: low-speed `+0xd4/+0xc74/+0xc78` assist formula.
- `0xA35D60` known pre-VM charging formula is exposed as a separate export.
- `0x996930`: nine-axis triangle/AABB SAT plus `0x999840` plane overlap.
- `0x968AA0`: per-triangle local transform, SAT, first-hit result copy and
  the native `0x3eaaaa3b` centroid constant.

Still unresolved / not claimed:

- `0xA35D60` VM body consuming `wallCollGaugeCooldownTime`,
  `wallCollGaugeMaxVelLoss`, `wallCollGaugeMinVelBound` and
  `wallCollGaugeMinVelLoss`. The kernel sets status bit `0x1`; it never
  fabricates a speed loss.
- `0xA3CF80` dynamic-object pass: different container/iterator seams, not
  reversible without object fixtures.
- `0xA3CC21..0xA3CF29` post-assist rider-core velocity tail.

## Validate

```sh
node experiments/gf3044-collision/run.mjs
```

The command rebuilds the WASM, runs the original x86 function under Unicorn,
and compares 21 fields per state.

Current result:

```text
native oracle: 78/78 states
deep-wall       14 states  0 mismatches
deep-boundary   10 states  0 mismatches
shallow-event   10 states  0 mismatches
shallow-cooldown 8 states  0 mismatches
gauge-scale      8 states  0 mismatches
low-speed-assist 18 states  0 mismatches
low-speed-boundary 6 states 0 mismatches
no-hit           4 states  0 mismatches
ALL: 1638 comparisons, 0 mismatches, maxUlp 0

tri-box: 56 states, 0 mismatches
pick: 56 states (48 hits), 0 mismatches
```

The oracle stubs only the scene pick, event/audio calls, the deep-wall notify
call and the vtable time source. The response arithmetic and component
getters/setters execute from the original image.

## TypeScript integration (default off)

`?gf3044WasmCollision=1&gf3044WasmCamera=1` enables the wall kernel and
chase camera independently of the lateral, drivetrain and gauge kernels.
`gf3044Wasm=0` and `gf3044WasmPhysics=0` each veto the wall flag. For a
combined run, set `gf3044WasmCollision=1` alongside `gf3044Wasm=1`.

`TrackCollision.queryWall` selects the mesh contact and returns its
horizontal normal and penetration depth. `KartVehicle.resolveWallContact`
applies the TS depth correction before testing the inward component of
world velocity. For a closing mesh contact it passes the selected normal,
the world velocity, the body basis and the current substep duration to
`0xA3C250` with the deep response selected. The vehicle commits the
returned horizontal velocity once. TS owns vertical motion, count, sound
dispatch, the existing impact cooldown and gauge/steering bookkeeping.
The corridor-width fallback also uses TS. A disabled flag or failed
fetch/ABI check leaves the existing TS response active.

Real-wall A/B (`factory_R02`, probe 001 container, 12 m/s, one 2 ms step):

```text
contact         x 171.725850  z -347.829999  depth 0.459670
TS response     speed -6.021720  speed loss 5.978280
WASM response   speed -8.430408  speed loss 3.569592
slide direction error 0.000091 deg
collisionCount  1 / 1 (event dispatch preserved)
```

The native response uses restitution
`0.7 * |dot(forward, normal)|`, so a head-on hit leaves more rebound than the
previous TS `wallRestitution: 0.5`. `+0xcc/+0xd0`, the wall-count/cooldown
telemetry and the low-speed `+0xd4` assist are returned by the kernel but are
not yet consumed by the game loop; they remain A/B diagnostics.

`tests/gf3044-wasm-collision.spec.ts` covers the ABI build, the native
oracles, the frame mapping and the off/on vehicle contract. It also checks
the `castle_I02` rail with and without its authored node, and equal
trajectories with zero WASM responses on the `village` lower/upper deck
and across the crest through landing.

## Ordinary F5 replay

Run against a local build in an isolated worktree. The driver enters through
the room and track picker, presses F5 and sends the same browser keyboard
events in each mode. It captures calls to the real WASM export and reads the
vehicle and HUD after writeback. `missing` returns 404 for the separately
served WASM file, and `kill` exercises `gf3044WasmPhysics=0`.

```sh
node experiments/gf3044-collision/race-wall.mjs \
  --url=http://127.0.0.1:54915/ --out=/path/to/evidence \
  --revision="$(git rev-parse HEAD)"
```

The check requires one counted impact and one `crash` sound for each hit.
During the glancing runout, later substeps can generate fresh closing
contacts as the kart slides along the rail. The driver logs each response
and checks for one writeback per closing contact with the same face normal
in each substep. It also checks no-contact driving and restart from the
pause menu. `matrix.json` and the individual JSON files retain the actual
ABI input and output. Those input states can be replayed with
`native-oracle/oracle.py` using `{"states":[...]}`.

The `39d73350`-based candidate passed the 12-case browser matrix. The
22 invocations from the two enabled impacts and their follow-through
matched native x86 across all 462 compared fields. Browser traces, native
inputs/outputs, screenshots and test logs are in
`/Volumes/SNDK/private-tmp/gf3044-static-wall-evidence/`.
The browser runs kept the chase camera on WASM and drivetrain WASM off.

For the integrated candidate, include `gf3044Wasm=1` and
`gf3044WasmFrameClock=1` in the base URL and select `--modes=off,on,missing`.
The replay then requires active lateral and drivetrain kernel counters and
the WASM frame-clock counter. Add `drift` to `--cases` to exercise the gauge
on a contact-free segment. The browser probe records every assignment of
the horizontal velocity components during the wall response and requires
exactly one assignment per axis for each WASM call.
