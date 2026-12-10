/**
 * P3563 live-state values that fill GF3044 0xA39040 record slots.
 *
 * Evidence: `C:\Users\iDiot\gf3044-p3\straight.jsonl` (P3563 kernel RVA
 * 0xB53F80, 23,716 substeps, surface mode 0 for the whole capture). The
 * capture's 4096-byte `snap` payloads are unusable (`[object ArrayBuffer]`
 * serialization bug in the P3-A hook), so only the explicitly read fields
 * and static P3563 disassembly are used here.
 *
 * The surface table lives at P3563 `this + 0xd20 + mode*0x58`; GF3044 uses
 * `this + 0xc98 + mode*0x58`. The group-2 offsets are identical (rec_* at
 * row +0x30/+0x34/+0x38). Values below are the P3563 runtime values, not
 * inferred GF3044 defaults.
 */

export interface Gf3044P3563SurfaceRow {
  readonly mode: 0 | 1 | 2;
  /** Group 1 +0x00: surface speed divisor. */
  readonly div: number;
  /** Group 1 +0x0c: grip-blend multiplier. */
  readonly blendMul: number;
  /** Group 1 +0x1c: auto-slip gate. */
  readonly autoSlipGate: number;
  /** Group 2 +0x2c: drift divisor. */
  readonly driftDiv: number;
  /** Group 2 +0x30: rec_front_add. */
  readonly frontAdd: number;
  /** Group 2 +0x34: rec_rear_add. */
  readonly rearAdd: number;
  /** Group 2 +0x38: rec_drift_mul. */
  readonly driftMul: number;
  /** Group 2 +0x3c: linger front add. */
  readonly lingerFrontAdd: number;
  /** Group 2 +0x40: linger rear add. */
  readonly lingerRearAdd: number;
  /** Group 2 +0x44: linger drift multiplier. */
  readonly lingerDriftMul: number;
  /** Group 2 +0x50: active drift steer scale. */
  readonly driftSteerScale: number;
  /** Group 2 +0x54: linger steer scale. */
  readonly lingerSteerScale: number;
}

/**
 * P3563 runtime rows, read from the first capture frame (before throttle
 * input; all rows stayed byte-identical across the capture).
 *
 * Row numbering is build-specific. The GF3044 0xa36890 initializer writes
 * row 0 = 340/-1/-1/0.6/0.85 and row 2 = 180/0.5/0.6/-2/-2, while P3563
 * runs with row 0 = 120 neutral and row 1 = 340, row 2 = 180. Do not treat
 * P3563 mode N as GF3044 mode N without a caller-side translation.
 */
export const GF3044_P3563_SURFACE_ROWS: readonly Gf3044P3563SurfaceRow[] = [
  {
    mode: 0,
    div: 120,
    blendMul: 1,
    autoSlipGate: 1,
    driftDiv: 120,
    frontAdd: 0,
    rearAdd: 0,
    driftMul: 1,
    lingerFrontAdd: 0,
    lingerRearAdd: 0,
    lingerDriftMul: 1,
    driftSteerScale: 1,
    lingerSteerScale: 1,
  },
  {
    mode: 1,
    div: 340,
    blendMul: 1,
    autoSlipGate: 0.6000000238418579,
    driftDiv: 120,
    frontAdd: 0,
    rearAdd: 0,
    driftMul: 1,
    lingerFrontAdd: 0,
    lingerRearAdd: 0,
    lingerDriftMul: 1,
    driftSteerScale: 1,
    lingerSteerScale: 1,
  },
  {
    mode: 2,
    div: 180,
    blendMul: 0.5,
    autoSlipGate: 0.6000000238418579,
    driftDiv: 120,
    frontAdd: -2,
    rearAdd: -2,
    driftMul: 1,
    lingerFrontAdd: 0,
    lingerRearAdd: 0,
    lingerDriftMul: 1,
    driftSteerScale: 1,
    lingerSteerScale: 1,
  },
];

/** P3563 record values used by the production surface-0 path. */
export const GF3044_P3563_MODE0 = GF3044_P3563_SURFACE_ROWS[0];

/** P3563 +0x6e5 flag (GF3044 +0x6b9): 0 for the straight capture. */
export const GF3044_P3563_FLAG_6E5 = 0;

/** P3563 +0x65c decaying slip/linger force (GF3044 +0x640): 0 at spawn. */
export const GF3044_P3563_SLIP_FORCE_65C = 0;

/**
 * Offset pairs confirmed by P3563 disassembly plus the GF3044 dump.
 * `null` means the P3563 counterpart is not established; do not treat a
 * same-numbered P3563 field as equivalent (notably +0x614 is a vec3 force
 * accumulator in P3563, while GF3044 +0x614 is a byte selector).
 */
export const GF3044_P3563_OFFSETS = {
  surfaceMode: { p3563: 0x1d0, gf3044: 0x1d0 },
  vForward: { p3563: 0xadc, gf3044: 0xa5c },
  vLateral: { p3563: 0xae0, gf3044: 0xa60 },
  speedWorld: { p3563: 0xaf0, gf3044: 0xa70 },
  steerRaw: { p3563: 0xaa0, gf3044: 0xa20 },
  steerRad: { p3563: 0xaa4, gf3044: 0xa24 },
  driftInput: { p3563: 0xaf4, gf3044: 0xa74 },
  linger: { p3563: 0xaf8, gf3044: 0xa78 },
  trigger: { p3563: 0xb08, gf3044: 0xa88 },
  triggerTimer: { p3563: 0xb0c, gf3044: 0xa8c },
  entryWasForward: { p3563: 0xb5c, gf3044: 0xadc },
  flag6B9: { p3563: 0x6e5, gf3044: 0x6b9 },
  slipForce640: { p3563: 0x65c, gf3044: 0x640 },
  surfaceTable: { p3563: 0xd20, gf3044: 0xc98 },
  recFrontAdd: { p3563: 0xd50, gf3044: 0xcc8 },
  recRearAdd: { p3563: 0xd54, gf3044: 0xccc },
  recDriftMul: { p3563: 0xd58, gf3044: 0xcd0 },
  forceAccumulator: { p3563: 0x614, gf3044: 0x5fc },
  torqueAccumulator: { p3563: 0x620, gf3044: 0x608 },
} as const;

/** Look up a P3563 surface row, or null for an unsupported mode. */
export function gf3044P3563SurfaceRow(
  mode: number,
): Gf3044P3563SurfaceRow | null {
  if (!Number.isInteger(mode) || mode < 0 || mode > 2) return null;
  return GF3044_P3563_SURFACE_ROWS[mode];
}
