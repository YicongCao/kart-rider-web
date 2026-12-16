import { parseGf3044Flag, resolveGf3044WasmCollisionFlag, resolveGf3044WasmFlags } from "./gf3044-wasm-flags";

export const GF3044_DEBUG_STORAGE_KEY = "kart-rider-remake.gf3044-debug.v1";
// Marks a share link containing only defaults so the recipient's settings cannot override it.
const DEFAULT_LINK_MARKER = "gf3044Debug";

const coreFlags = [
  { key: "gf3044Wasm", label: "三核总开关", syntax: "boolean" },
  { key: "gf3044WasmPhysics", label: "物理对", syntax: "boolean" },
  { key: "gf3044WasmRaceCore", label: "竞赛内核", syntax: "boolean" },
  { key: "gf3044WasmGauge", label: "集气", syntax: "boolean" },
  { key: "gf3044WasmKernel", label: "横向力 A39040", syntax: "boolean" },
  { key: "gf3044WasmDrivetrain", label: "纵向驱动 A387C0", syntax: "boolean" },
  { key: "gf3044WasmSupport", label: "四轮支撑观察", syntax: "binary" },
  { key: "gf3044WasmAttitude", label: "姿态计算观察", syntax: "binary" },
  { key: "gf3044WasmAttitudeWriter", label: "姿态写回", syntax: "binary" },
  { key: "gf3044WasmCollision", label: "碰撞", syntax: "boolean" },
] as const;

const diagnosticFlags = [
  { key: "gf3044WasmCamera", label: "相机", syntax: "binary" },
  { key: "gf3044WasmDriveCamera", label: "Drive 相机", syntax: "binary" },
  { key: "gf3044WasmFrameClock", label: "帧时钟", syntax: "binary" },
  { key: "gf3044DirectionJump", label: "方向跳板", syntax: "binary" },
  { key: "gf3044WasmTrackMechanics", label: "赛道机制", syntax: "binary" },
  { key: "gf3044WasmVehicleStep", label: "车辆子步观察", syntax: "binary" },
  { key: "gf3044WasmSceneRay", label: "场景射线观察", syntax: "binary" },
  { key: "gf3044CoreShadow", label: "共享核心影子", syntax: "boolean" },
  { key: "gf3044WallCountersteer", label: "贴墙反打", syntax: "binary" },
] as const;

export const GF3044_DEBUG_GROUPS = [
  { label: "核心与物理", flags: coreFlags },
  { label: "赛道与诊断", flags: diagnosticFlags },
] as const;
export const GF3044_DEBUG_FLAGS = GF3044_DEBUG_GROUPS.flatMap(({ flags }) => [...flags]);

export type Gf3044DebugFlag = typeof GF3044_DEBUG_FLAGS[number]["key"];
export type Gf3044DebugMode = "" | "1" | "0";
export type PracticeEngine = "ts" | "wasm" | "kartsim";

export function isPracticeEngine(value: string | null): value is PracticeEngine {
  return value === "ts" || value === "wasm" || value === "kartsim";
}

export function practiceEngineOverride(query: URLSearchParams): PracticeEngine | null {
  if (GF3044_DEBUG_FLAGS.some(({ key }) => key !== "gf3044WasmCamera" && query.has(key))) {
    return resolveGf3044DebugRuntime(query).gf3044WasmRaceCore ? "wasm" : "ts";
  }
  return query.has(DEFAULT_LINK_MARKER) ? "kartsim" : null;
}

export const GF3044_LEGACY_WRITERS: ReadonlySet<Gf3044DebugFlag> = new Set([
  "gf3044WasmAttitudeWriter", "gf3044WasmDriveCamera", "gf3044WallCountersteer",
]);
export const GF3044_LEGACY_CONTROLS = import.meta.env?.DEV === true && import.meta.env.MODE === "legacy-controls";

function hasGf3044Params(query: URLSearchParams) {
  return Array.from(query.keys()).some((key) => key.startsWith("gf3044"));
}

export function getGf3044DebugParams(source: URLSearchParams): URLSearchParams {
  const params = new URLSearchParams();
  for (const { key } of GF3044_DEBUG_FLAGS) {
    for (const value of source.getAll(key)) params.append(key, value);
  }
  return params;
}

export function resolveGf3044DebugQuery(search: string, stored: string | null): URLSearchParams {
  const query = new URLSearchParams(search);
  // A pasted configuration is complete, including flags absent from its URL.
  if (stored && !hasGf3044Params(query)) {
    for (const [key, value] of getGf3044DebugParams(new URLSearchParams(stored))) {
      query.append(key, value);
    }
  }
  return query;
}

export function readGf3044DebugQuery(): URLSearchParams {
  if (typeof window === "undefined") return new URLSearchParams();
  let stored: string | null = null;
  try {
    stored = window.localStorage.getItem(GF3044_DEBUG_STORAGE_KEY);
  } catch {
    // Direct URL flags also work when storage is unavailable.
  }
  return resolveGf3044DebugQuery(window.location.search, stored);
}

export function gf3044DebugUrl(currentHref: string, draft: URLSearchParams, share = false): URL {
  const url = new URL(currentHref);
  url.searchParams.delete(DEFAULT_LINK_MARKER);
  for (const { key } of GF3044_DEBUG_FLAGS) {
    url.searchParams.delete(key);
    for (const value of draft.getAll(key)) url.searchParams.append(key, value);
  }
  if (share && !hasGf3044Params(url.searchParams)) url.searchParams.set(DEFAULT_LINK_MARKER, "1");
  return url;
}

export function getGf3044DebugMode(
  query: URLSearchParams,
  { key, syntax }: typeof GF3044_DEBUG_FLAGS[number],
): Gf3044DebugMode | "invalid" {
  const value = query.get(key);
  if (value === null) return "";
  if (syntax === "binary") return value === "1" || value === "0" ? value : "invalid";
  const parsed = parseGf3044Flag(value);
  return parsed === null ? "invalid" : parsed ? "1" : "0";
}

export function resolveGf3044DebugRuntime(
  query: URLSearchParams,
  legacyControls = GF3044_LEGACY_CONTROLS,
): Record<Gf3044DebugFlag, boolean> {
  const core = resolveGf3044WasmFlags(query);
  const raceCoreRequested = parseGf3044Flag(query.get("gf3044WasmRaceCore")) === true;
  const physicsAllowed = parseGf3044Flag(query.get("gf3044Wasm")) !== false &&
    parseGf3044Flag(query.get("gf3044WasmPhysics")) !== false;
  const chaseCamera = query.get("gf3044WasmCamera") === "1";
  const directionJump = query.get("gf3044DirectionJump") === "1";
  const trackMechanics = query.get("gf3044WasmTrackMechanics") === "1" &&
    directionJump && query.get("gf3044WasmPhysics") !== "0" &&
    !(core.source === "gf3044Wasm" && !core.physics);
  const runtime = {
    gf3044Wasm: parseGf3044Flag(query.get("gf3044Wasm")) === true,
    gf3044WasmPhysics: core.physics,
    gf3044WasmGauge: core.gauge,
    gf3044WasmKernel: core.lateralKernel,
    gf3044WasmDrivetrain: core.drivetrain,
    gf3044WasmRaceCore: physicsAllowed && raceCoreRequested,
    gf3044WasmVehicleStep: physicsAllowed && query.get("gf3044WasmVehicleStep") === "1",
    gf3044WasmSceneRay: physicsAllowed && query.get("gf3044WasmSceneRay") === "1",
    gf3044WasmSupport: physicsAllowed && query.get("gf3044WasmSupport") === "1",
    gf3044WasmAttitude: query.get("gf3044WasmAttitude") === "1",
    gf3044WasmAttitudeWriter: physicsAllowed && query.get("gf3044WasmAttitudeWriter") === "1",
    gf3044WasmCamera: chaseCamera,
    gf3044WasmDriveCamera: query.get("gf3044WasmDriveCamera") === "1" && !chaseCamera,
    gf3044WasmFrameClock: query.get("gf3044WasmFrameClock") === "1",
    gf3044WasmCollision: resolveGf3044WasmCollisionFlag(query),
    gf3044DirectionJump: directionJump,
    gf3044WasmTrackMechanics: trackMechanics,
    gf3044CoreShadow: core.shadow,
    gf3044WallCountersteer: query.get("gf3044WallCountersteer") === "1",
  };
  if (!legacyControls || raceCoreRequested) {
    for (const key of GF3044_LEGACY_WRITERS) runtime[key] = false;
  }
  return runtime;
}
