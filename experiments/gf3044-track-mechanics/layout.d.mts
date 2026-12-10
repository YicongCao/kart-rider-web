/** Type declarations for experiments/gf3044-track-mechanics/layout.mjs. */
export const FIELDS: string[];
export const INT_FIELDS: Set<string>;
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
