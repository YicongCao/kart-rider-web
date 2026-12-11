/**
 * Runtime entry for the GF3044 WASM subsystems.
 *
 * `?gf3044Wasm=1` enables the lateral force kernel, the longitudinal
 * drivetrain and the drift gauge together; `?gf3044Wasm=0` is the kill
 * switch and wins over every legacy flag. The per-subsystem controls remain
 * available for A/B runs:
 *   - `?gf3044WasmPhysics=1|0`  A39040 + A387C0 (physics pair)
 *   - `?gf3044WasmGauge=1|0`    A35D60 drift gauge
 *   - `?gf3044WasmKernel=1`     legacy A39040-only isolation
 *   - `?gf3044WasmDrivetrain=1` legacy A387C0-only isolation
 *
 * Defaults stay off until the PHYS-B09 gate has real same-version evidence
 * for straight, corner-11 and surface 1/2, including a real contact-mode
 * source for the track surface sampler. The no-parameter path reads these
 * constants directly; explicit per-subsystem flags still isolate one kernel.
 */

/** Gate decision for the unified physics pair. */
export const GF3044_WASM_PHYSICS_DEFAULT = false;
/** Gate decision for the drift-gauge kernel. */
export const GF3044_WASM_GAUGE_DEFAULT = false;

export type Gf3044WasmFlagSource =
  | "default"
  | "gf3044Wasm"
  | "gf3044WasmPhysics"
  | "gf3044WasmGauge"
  | "legacy";

export interface Gf3044WasmRuntimeFlags {
  /** Unified physics pair value; mirrors the default unless queried. */
  readonly physics: boolean;
  /** A39040 lateral kernel. */
  readonly lateralKernel: boolean;
  /** A387C0 drivetrain kernel. */
  readonly drivetrain: boolean;
  /** A35D60 drift-gauge kernel. */
  readonly gauge: boolean;
  /**
   * Development-only shadow run of the single-instance shared core.
   * It never applies forces or changes the default path.
   */
  readonly shadow: boolean;
  readonly source: Gf3044WasmFlagSource;
  /** True when a unified kill switch disabled otherwise-enabled kernels. */
  readonly killedByUnifiedSwitch: boolean;
}

export interface Gf3044WasmFlagDefaults {
  physics?: boolean;
  gauge?: boolean;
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

export function resolveGf3044AttitudeFlags(params: URLSearchParams) {
  return {
    shadow: parseFlag(params.get("gf3044CoreAttitudeShadow")) === true,
    requested: parseFlag(params.get("gf3044WasmAttitude")) === true,
  };
}

export function resolveGf3044WasmCollisionFlag(params: URLSearchParams): boolean {
  return parseFlag(params.get("gf3044Wasm")) !== false &&
    parseFlag(params.get("gf3044WasmPhysics")) !== false &&
    parseFlag(params.get("gf3044WasmCollision")) === true;
}

/**
 * Resolve the runtime flags from a query string or URLSearchParams.
 * Invalid values are ignored (fall back to the default / legacy flags).
 */
export function resolveGf3044WasmFlags(
  search: string | URLSearchParams | null | undefined,
  defaults: Gf3044WasmFlagDefaults = {},
): Gf3044WasmRuntimeFlags {
  const params =
    search instanceof URLSearchParams
      ? search
      : new URLSearchParams(search ?? "");
  const physicsDefault =
    defaults.physics ?? GF3044_WASM_PHYSICS_DEFAULT;
  const gaugeDefault = defaults.gauge ?? GF3044_WASM_GAUGE_DEFAULT;
  const all = parseFlag(params.get("gf3044Wasm"));
  const physicsFlag = parseFlag(params.get("gf3044WasmPhysics"));
  const gaugeFlag = parseFlag(params.get("gf3044WasmGauge"));
  const legacyKernel = parseFlag(params.get("gf3044WasmKernel")) === true;
  const legacyDrivetrain =
    parseFlag(params.get("gf3044WasmDrivetrain")) === true;
  const shadow = parseFlag(params.get("gf3044CoreShadow")) === true;

  if (all !== null) {
    return {
      physics: all,
      lateralKernel: all,
      drivetrain: all,
      gauge: all,
      shadow,
      source: "gf3044Wasm",
      killedByUnifiedSwitch:
        !all &&
        (legacyKernel ||
          legacyDrivetrain ||
          gaugeFlag === true ||
          physicsDefault ||
          gaugeDefault),
    };
  }

  const anyLegacy = legacyKernel || legacyDrivetrain;
  const lateralKernel =
    physicsFlag !== null
      ? physicsFlag
      : anyLegacy
        ? legacyKernel
        : physicsDefault;
  const drivetrain =
    physicsFlag !== null
      ? physicsFlag
      : anyLegacy
        ? legacyDrivetrain
        : physicsDefault;
  const gauge =
    gaugeFlag !== null ? gaugeFlag : gaugeDefault;
  const physics =
    physicsFlag !== null
      ? physicsFlag
      : anyLegacy
        ? false
        : physicsDefault;
  const source: Gf3044WasmFlagSource =
    physicsFlag !== null
      ? "gf3044WasmPhysics"
      : gaugeFlag !== null
        ? "gf3044WasmGauge"
        : anyLegacy
          ? "legacy"
          : "default";
  return {
    physics,
    lateralKernel,
    drivetrain,
    gauge,
    shadow,
    source,
    killedByUnifiedSwitch:
      physicsFlag === false && (anyLegacy || physicsDefault),
  };
}
