/**
 * GF3044 per-surface record rows feeding the 0xA39040 WASM kernel.
 *
 * Native layout: row base = vehicle + 0xc98 + mode*0x58 (mode 0/1/2).
 * Static values are transcribed from the surface-table initializer
 * 0xA36890 and the vehicle constructor (0xA465xx). Rechecking the
 * instruction stream shows that initializer writes row 0 (0xc98, 340.0)
 * and row 2 (0xd48, 180.0); row 1 (0xcf0) is not statically written.
 * Runtime values that have no static writer (rec_* add/mul, the row-2
 * group, the blend scales) use the P3563 proxy only where explicitly
 * documented. A `null` required field makes the kernel adapter fall back
 * to the TS drift path for that mode — no guessed tuning is fed to the
 * kernel.
 */

export interface Gf3044SurfaceRow {
  /** group1 +0x00 speed divisor (surface blend / mode-1 drift). */
  div: number | null;
  /** group1 +0x0c grip-blend multiplier. */
  blendMul: number | null;
  /** group1 +0x1c auto-slip gate. */
  autoSlipGate: number | null;
  /** group2 +0x00 (0x2c) mode-1 drift divisor. */
  driftDiv: number | null;
  /** group2 +0x30 front grip add. */
  frontAdd: number | null;
  /** group2 +0x34 rear grip add. */
  rearAdd: number | null;
  /** group2 +0x38 drift slip mul. */
  driftMul: number | null;
  /** group2 +0x3c linger front add. */
  lingerFrontAdd: number | null;
  /** group2 +0x40 linger rear add. */
  lingerRearAdd: number | null;
  /** group2 +0x44 linger drift mul. */
  lingerDriftMul: number | null;
  /** group2 +0x50 active-drift steer scale. */
  driftSteerScale: number | null;
  /** group2 +0x54 linger steer scale. */
  lingerSteerScale: number | null;
}

export interface Gf3044SurfaceRecords {
  rows: [Gf3044SurfaceRow, Gf3044SurfaceRow, Gf3044SurfaceRow];
  /** +0x634 surface blend quadratic coefficient. */
  c634: number;
  /** +0x638 surface blend offset coefficient. */
  c638: number;
  /** +0x63c auto-slip gate enable byte. */
  b63c: number;
}

const row = (values: Partial<Gf3044SurfaceRow>): Gf3044SurfaceRow => ({
  div: null,
  blendMul: null,
  autoSlipGate: null,
  driftDiv: null,
  frontAdd: null,
  rearAdd: null,
  driftMul: null,
  lingerFrontAdd: null,
  lingerRearAdd: null,
  lingerDriftMul: null,
  driftSteerScale: null,
  lingerSteerScale: null,
  ...values,
});

/**
 * Defaults: GF3044 static rows plus the documented P3563 proxy for the
 * rec_* slots. The mode-1 runtime fields stay null (kernel falls back)
 * until a GF3044 live sample fills them.
 *
 * Static writers (dump rva 0xa36890 / constructor 0xa4652x):
 *   - row 0: div(row+0x00)=340, gate(row+0x1c)=0.6,
 *     row[1]=-1.0, row[2]=-1.0, row[18]=0.85 (the row[1]/row[2] pair is
 *     NOT the A39040 rec_front_add/rec_rear_add offsets row+0x30/0x34, so
 *     it is not mapped into ABI fields);
 *   - row 2: div(row+0x00)=180, blendMul(row+0x0c)=0.5,
 *     gate(row+0x1c)=0.6, frontAdd(row+0x30)=-2.0, rearAdd(row+0x34)=-2.0;
 *   - row 1 is not written by 0xA36890.
 *   - c634=2, c638=0.5, b63c=1, +0x640 reset to 0, a30/a34=0, mode=0.
 */
export const GF3044_SURFACE_RECORDS: Gf3044SurfaceRecords = {
  rows: [
    row({
      div: 340,
      autoSlipGate: 0.6,
      /* P3563 proxy: GF3044 mode-0 rec_* has no static writer. */
      frontAdd: 0,
      rearAdd: 0,
      driftMul: 1,
    }),
    /* GF3044 row 1 is unwritten; keep the adapter on the TS fallback. */
    row({}),
    row({
      div: 180,
      blendMul: 0.5,
      autoSlipGate: 0.6,
      frontAdd: -2.0,
      rearAdd: -2.0,
      /* P3563 proxy: GF3044 mode-2 drift mul has no static writer. */
      driftMul: 1,
    }),
  ],
  c634: 2,
  c638: 0.5,
  b63c: 1,
};

/** Fields the kernel can touch for a given mode (gate only when b63c). */
export function gf3044RowComplete(
  mode: number,
  b63c: number,
  records: Gf3044SurfaceRecords = GF3044_SURFACE_RECORDS,
): boolean {
  if (mode < 0 || mode > 2) return false;
  const r = records.rows[mode];
  if (mode === 0) {
    return r.frontAdd !== null && r.rearAdd !== null && r.driftMul !== null;
  }
  const common =
    r.div !== null &&
    r.blendMul !== null &&
    r.frontAdd !== null &&
    r.rearAdd !== null &&
    r.driftMul !== null;
  const gate = b63c ? r.autoSlipGate !== null : true;
  if (mode === 1) {
    return (
      common &&
      gate &&
      r.driftDiv !== null &&
      r.lingerFrontAdd !== null &&
      r.lingerRearAdd !== null &&
      r.lingerDriftMul !== null &&
      r.driftSteerScale !== null &&
      r.lingerSteerScale !== null
    );
  }
  return common && gate;
}
