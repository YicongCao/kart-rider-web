# GF3044 wall collision WASM core

This directory validates the pure response path of `0xA3C250` / `0xA3CF80`.
The kernel is in `wasm-src/gf3044_collision.c`; the flat ABI is in
`wasm-src/gf3044_collision_abi.h`.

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

## Covered native path

- `0xA3C3B3..0xA3C5D9`: side test, deep-wall position push, `+0xcc/+0xd0`
  tangent damping, `+0xaec` penetration.
- `0xA3C5DE..0xA3C77D`: shallow event dispatch/count/cooldown and
  `+0xaac *= +0x824` gauge scaling.
- `0xA3C8D6..0xA3CC21`: low-speed `+0xd4/+0xc74/+0xc78` assist formula is
  implemented, but the first oracle set intentionally stops before it.
- `0xA35D60` known pre-VM charging formula is exposed as a separate export.

Still unresolved / not claimed:

- `0xA35D60` VM body consuming `wallCollGaugeCooldownTime`,
  `wallCollGaugeMaxVelLoss`, `wallCollGaugeMinVelBound` and
  `wallCollGaugeMinVelLoss`. The kernel sets status bit `0x1`; it never
  fabricates a speed loss.
- `0xA3CF80` second field/body group: the TS caller invokes the same kernel
  twice once wired.
- `0xA3CC21..0xA3CF29` post-assist rider-core velocity tail.

## Validate

```sh
node experiments/gf3044-collision/run.mjs
```

The command rebuilds the WASM, runs the original x86 function under Unicorn,
and compares 21 fields per state.

Current result:

```text
native oracle: 54/54 states
deep-wall       14 states  0 mismatches
deep-boundary   10 states  0 mismatches
shallow-event   10 states  0 mismatches
shallow-cooldown 8 states  0 mismatches
gauge-scale      8 states  0 mismatches
no-hit           4 states  0 mismatches
ALL: 1134 comparisons, 0 mismatches, maxUlp 0
```

The oracle stubs only the scene pick, event/audio calls, the deep-wall notify
call and the vtable time source. The response arithmetic and component
getters/setters execute from the original image.
