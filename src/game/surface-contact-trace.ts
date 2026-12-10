import type { Gf3044SurfaceRow } from "./gf3044-surface-records";
import type { GroundContact } from "./track-collision";

export type WheelContactName = "FR" | "FL" | "RR" | "RL";

export interface WheelGroundContact {
  wheel: 0 | 1 | 2 | 3;
  name: WheelContactName;
  x: number;
  z: number;
  active: boolean;
  contact: {
    faceKey: string;
    mesh: number;
    firstIndex: number;
    triangleOrdinal: number;
    surface?: string;
    surfaceMode?: 0 | 1 | 2;
    height: number;
    slopeX: number;
    slopeZ: number;
    cellOrder: number;
    considered: number;
  } | null;
}

export interface SurfaceWasmTrace {
  enabled: boolean;
  requested: boolean;
  supported: boolean;
  executed: boolean;
  fallbackReason: string | null;
}

/** One fixed 2 ms vehicle substep with the wheel contacts that selected the mode. */
export interface SurfaceStepTrace {
  index: number;
  time: number;
  /** Monotonic substep counter, independent of trace enablement. */
  substep: number;
  speedBeforeKmh: number;
  speedAfterKmh: number;
  speedDeltaKmh: number;
  forwardSpeedBefore: number;
  forwardSpeedAfter: number;
  lateralSpeedBefore: number;
  lateralSpeedAfter: number;
  wheels: WheelGroundContact[];
  selectedWheel: 0 | 1 | 2 | 3 | null;
  mode: 0 | 1 | 2;
  modeSource: "wheel-contact" | "sampler" | "default";
  surfaceLabel?: string;
  faceKey?: string;
  grip: number;
  /** Where the mode row values come from; never a track/theme-name guess. */
  tuningSource: string;
  surfaceRecord: Gf3044SurfaceRow | null;
  wasm: SurfaceWasmTrace;
}

export const MAX_SURFACE_TRACE_ENTRIES = 4096;

export function contactTrace(contact: GroundContact | null): WheelGroundContact["contact"] {
  if (!contact) return null;
  return {
    faceKey: contact.faceKey,
    mesh: contact.mesh,
    firstIndex: contact.firstIndex,
    triangleOrdinal: contact.triangleOrdinal,
    surface: contact.surface,
    surfaceMode: contact.surfaceMode,
    height: contact.y,
    slopeX: contact.slopeX,
    slopeZ: contact.slopeZ,
    cellOrder: contact.selection.cellOrder,
    considered: contact.selection.considered,
  };
}
