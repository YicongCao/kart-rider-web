export const GF3044_WASM_DEFAULTS = {
  enabled: true,
  physics: true,
  gauge: true,
  attitudeWriter: true,
  collision: true,
  frameClock: true,
  chaseCamera: true,
  directionJump: true,
  trackMechanics: true,
  driveCamera: false,
  wallCountersteer: false,
  shadow: false,
} as const;

export const GF3044_WASM_PHYSICS_DEFAULT = GF3044_WASM_DEFAULTS.physics;
export const GF3044_WASM_GAUGE_DEFAULT = GF3044_WASM_DEFAULTS.gauge;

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

export function parseGf3044Flag(value: string | null): boolean | null {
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

export function resolveGf3044WasmCollisionFlag(params: URLSearchParams): boolean {
  return (parseGf3044Flag(params.get("gf3044Wasm")) ?? GF3044_WASM_DEFAULTS.enabled) &&
    (parseGf3044Flag(params.get("gf3044WasmCollision")) ?? GF3044_WASM_DEFAULTS.collision);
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
  const all = parseGf3044Flag(params.get("gf3044Wasm"));
  const physicsFlag = parseGf3044Flag(params.get("gf3044WasmPhysics"));
  const gaugeFlag = parseGf3044Flag(params.get("gf3044WasmGauge"));
  const legacyKernel = parseGf3044Flag(params.get("gf3044WasmKernel"));
  const legacyDrivetrain = parseGf3044Flag(params.get("gf3044WasmDrivetrain"));
  const enabled = all ?? GF3044_WASM_DEFAULTS.enabled;
  const isolate = physicsFlag === null && all === null && (legacyKernel === true || legacyDrivetrain === true);
  const pair = enabled && (physicsFlag ?? all ?? physicsDefault);
  const lateralKernel = isolate ? enabled && legacyKernel === true : pair && legacyKernel !== false;
  const drivetrain = isolate ? enabled && legacyDrivetrain === true : pair && legacyDrivetrain !== false;
  const source: Gf3044WasmFlagSource = all !== null ? "gf3044Wasm"
    : physicsFlag !== null ? "gf3044WasmPhysics"
    : gaugeFlag !== null ? "gf3044WasmGauge"
    : legacyKernel !== null || legacyDrivetrain !== null ? "legacy" : "default";
  return {
    physics: lateralKernel && drivetrain,
    lateralKernel,
    drivetrain,
    gauge: enabled && (gaugeFlag ?? all ?? gaugeDefault),
    shadow: enabled && (parseGf3044Flag(params.get("gf3044CoreShadow")) ?? GF3044_WASM_DEFAULTS.shadow),
    source,
    killedByUnifiedSwitch: (!enabled && (physicsDefault || gaugeDefault || physicsFlag === true || gaugeFlag === true ||
      legacyKernel === true || legacyDrivetrain === true)) ||
      (physicsFlag === false && (physicsDefault || legacyKernel === true || legacyDrivetrain === true)),
  };
}
