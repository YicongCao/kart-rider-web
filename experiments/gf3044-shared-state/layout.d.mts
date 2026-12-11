/** Type declarations for experiments/gf3044-shared-state/layout.mjs. */
export const FIELDS: string[];
export const OFFSETS: Record<string, number>;
export const STATE_SIZE: number;
export const TRACE_FIELDS: string[];
export const TRACE_OFFSETS: Record<string, number>;
export const TRACE_SIZE: number;
export const STEP_INPUT_FIELDS: string[];
export const STEP_OUTPUT_FIELDS: string[];
export declare function writeCore(
  view: DataView,
  state: Record<string, number>,
  base?: number,
): void;
export declare function readCore(
  view: DataView,
  base?: number,
): Record<string, number>;
export declare function readTrace(
  view: DataView,
  base?: number,
): Record<string, number>;
export declare function readFields(
  view: DataView,
  base: number,
  names: readonly string[],
): { values: Record<string, number>; bytes: number };
export declare function writeFields(
  view: DataView,
  base: number,
  state: Record<string, number>,
  names: readonly string[],
): number;
export const ATTITUDE_VERSION: number;
export const ATTITUDE_BASE: number;
export const ATTITUDE_FIELDS: string[];
export const ATTITUDE_OFFSETS: Record<string, number>;
export const ATTITUDE_SIZE: number;
export const ATTITUDE_F32_START: number;
export const ATTITUDE_JUMP: number;
export const ATTITUDE_IDLE: number;
