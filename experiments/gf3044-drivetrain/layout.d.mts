/** Type declarations for experiments/gf3044-drivetrain/layout.mjs. */
export const FIELDS: string[];
export const OFFSETS: Record<string, number>;
export const STATE_SIZE: number;
export declare function writeState(
  view: DataView,
  state: Record<string, number>,
  base?: number,
): void;
export declare function readState(
  view: DataView,
  base?: number,
): Record<string, number>;
export declare function withVectors(
  state: Record<string, number | number[]>,
): Record<string, number>;
