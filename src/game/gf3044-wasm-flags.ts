/**
 * Single runtime entry for the GF3044 physics WASM kernels.
 *
 * `?gf3044WasmPhysics=1` enables both the A39040 lateral kernel and the
 * A387C0 drivetrain kernel. `?gf3044WasmPhysics=0` is the kill switch and
 * wins over the legacy per-kernel A/B flags.
 *
 * The default stays off until the PHYS-B09 gate has A/B evidence for the
 * straight, corner-11 and surface 1/2 groups plus the regression suite. The
 * legacy `?gf3044WasmKernel=1` / `?gf3044WasmDrivetrain=1` flags remain so
 * the existing isolation A/B runs keep working.
 */

/** Gate decision for the unified physics switch. */
export const GF3044_WASM_PHYSICS_DEFAULT = false;

export type Gf3044WasmFlagSource =
  | "default"
  | "gf3044WasmPhysics"
  | "legacy";

export interface Gf3044WasmRuntimeFlags {
  /** Unified switch value; mirrors the default unless explicitly queried. */
  readonly physics: boolean;
  /** A39040 lateral kernel. */
  readonly lateralKernel: boolean;
  /** A387C0 drivetrain kernel. */
  readonly drivetrain: boolean;
  readonly source: Gf3044WasmFlagSource;
  /** False when `gf3044WasmPhysics=0` disabled an otherwise legacy run. */
  readonly killedByUnifiedSwitch: boolean;
}

function parseFlag(value: string | null): boolean | null {
  if (value === null) return null;
  switch (value.trim().toLowerCase()) {
    case "1":
    case "true":
    case "on":
      return true;
    case "0":
    case "false":
    case "off":
      return false;
    default:
      return null;
  }
}

/**
 * Resolve the runtime flags from a query string or URLSearchParams.
 * Invalid values are ignored (fall back to the default / legacy flags).
 */
export function resolveGf3044WasmFlags(
  search: string | URLSearchParams | null | undefined,
): Gf3044WasmRuntimeFlags {
  const params =
    search instanceof URLSearchParams
      ? search
      : new URLSearchParams(search ?? "");
  const unified = parseFlag(params.get("gf3044WasmPhysics"));
  const legacyKernel = parseFlag(params.get("gf3044WasmKernel")) === true;
  const legacyDrivetrain =
    parseFlag(params.get("gf3044WasmDrivetrain")) === true;
  if (unified !== null) {
    return {
      physics: unified,
      lateralKernel: unified,
      drivetrain: unified,
      source: "gf3044WasmPhysics",
      killedByUnifiedSwitch:
        !unified && (legacyKernel || legacyDrivetrain),
    };
  }

  if (legacyKernel || legacyDrivetrain) {
    return {
      physics: false,
      lateralKernel: legacyKernel,
      drivetrain: legacyDrivetrain,
      source: "legacy",
      killedByUnifiedSwitch: false,
    };
  }

  return {
    physics: GF3044_WASM_PHYSICS_DEFAULT,
    lateralKernel: GF3044_WASM_PHYSICS_DEFAULT,
    drivetrain: GF3044_WASM_PHYSICS_DEFAULT,
    source: "default",
    killedByUnifiedSwitch: false,
  };
}
