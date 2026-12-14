export type Vec3 = [number, number, number];

export interface TrackInfo {
  id: string;
  name: string;
  theme: string;
  accent: string;
  difficulty: number;
  music: string;
  card: string;
  thumb: string;
  minimap: string;
  minimapProjection: { centerX: number; centerY: number; scale: number };
  scene: string;
  sky: string;
  route: string;
  start: Vec3;
  startYaw: number;
  skyColor: string;
  fogColor: string;
  halfWidth: number;
  length: number;
}

export interface RoutePoint {
  p: Vec3;
  f: Vec3;
  u: Vec3;
  s: number;
  curvature: number;
}

export interface RouteData {
  length: number;
  halfWidth: number;
  points: RoutePoint[];
  warp?: { from: Vec3; to: Vec3; yaw: number; gate: [Vec3, Vec3, Vec3] };
}

export interface RouteSample {
  index: number;
  segment: number;
  s: number;
  x: number;
  y: number;
  z: number;
  forward: Vec3;
  up: Vec3;
  right: Vec3;
  lateral: number;
  roadWidth: number;
  onRoad: boolean;
}

export interface KartInput {
  throttle: boolean;
  brake: boolean;
  steer: number;
  drift: boolean;
  boost: boolean;
}

export interface KartSnapshot {
  x: number;
  y: number;
  z: number;
  yaw: number;
  speed: number;
  forwardSpeed: number;
  lateralSpeed: number;
  gauge: number;
  boosting: boolean;
  boostTimeLeft: number;
  drifting: boolean;
  driftPhase: "none" | "trigger" | "active" | "decay";
  driftCharge: number;
  wallHit: number;
  startBoost: boolean;
}

export interface RaceLap {
  number: number;
  time: number;
}

export interface TrackRecord {
  bestTime: number | null;
  bestLap: number | null;
  runs: number;
  bestRun?: {
    laps: number;
    kartId: string;
    collisionCount: number;
    nitroCount: number;
  };
}

export type RacePhase = "menu" | "loading" | "countdown" | "racing" | "paused" | "finished";

export type KartCatalogStatus =
  | "exported"
  | "assets_only"
  | "missing_model"
  | "unsupported";

export interface KartCatalogEntry {
  id: string;
  name: string;
  displayName: string;
  itemId: number | null;
  status: KartCatalogStatus;
  reason: string | null;
  grade: number | null;
  engineGrade: number | null;
  kartType: number | null;
  subCat: number | null;
  orgColorId: number | null;
  baseKart: string | null;
  addonId: string | null;
  hideChar: boolean;
  linkCharacterId: string | number | null;
  modelUrl: string | null;
  metaUrl: string | null;
  hasAnimationFile?: boolean;
}

export interface KartCatalogStats {
  catalog: number;
  exported: number;
  missingModel: number;
  assetsOnly: number;
}

export interface KartCatalog {
  version: number;
  source: string;
  stats: KartCatalogStats;
  karts: KartCatalogEntry[];
}

export interface KartPortSpec {
  name: string;
  kind?: string;
}

export interface KartRigMeta {
  root?: string | null;
  riderMount?: string | null;
  handle?: string | null;
  wheels?: Array<string | null>;
  ports?: Array<KartPortSpec | string>;
  firePorts?: Array<KartPortSpec | string>;
  hideCharacter?: boolean;
}

export interface KartTransformStates {
  idle?: string | null;
  transformIn?: string | null;
  boost?: string | null;
  transformOut?: string | null;
}

export interface KartTransformMeta {
  enabled?: boolean;
  accelFactor?: number;
  timeMs?: number;
  states?: KartTransformStates;
}

export interface KartMeta {
  version?: number;
  id?: string;
  name?: string;
  source?: unknown;
  rig?: KartRigMeta;
  transform?: KartTransformMeta;
  animations?: string[];
  parameters?: Record<string, unknown>;
}

export interface KartVisibilityKey {
  t: number;
  visible: boolean;
}

export interface KartVisibilityTrack {
  node: string;
  keys: KartVisibilityKey[];
}

export interface KartSequenceAnimation {
  durationMs: number;
  visibility?: KartVisibilityTrack[];
}

export interface KartAnimationsData {
  version?: number;
  sequences?: Record<string, KartSequenceAnimation>;
}

export type KartTransformState = "idle" | "transformIn" | "boost" | "transformOut";

export type CharacterCatalogStatus =
  | "exported"
  | "assets_only"
  | "missing_model"
  | "unsupported";

export interface CharacterCatalogEntry {
  id: string;
  name: string;
  displayName: string;
  itemId: number | null;
  status: CharacterCatalogStatus;
  reason: string | null;
  orgColorId: number | null;
  primaryColor: string | null;
  goggleType: string | null;
  sound: string | null;
  isDefaultStarter: boolean;
  isClassicBase: boolean;
  modelUrl: string | null;
  metaUrl: string | null;
  animationsUrl: string | null;
  previewUrl: string | null;
}

export interface CharacterCatalogStats {
  catalog: number;
  exported: number;
  missingModel: number;
  assetsOnly: number;
  unsupported: number;
}

export interface CharacterCatalog {
  version: number;
  source: string;
  defaultCharacterId: string;
  stats: CharacterCatalogStats;
  characters: CharacterCatalogEntry[];
}

export interface CharacterRigMeta {
  root?: string;
  skeletonRoot?: string;
  bones?: number;
  meshes?: string[];
  boundsMin?: Vec3;
  boundsMax?: Vec3;
}

export interface CharacterMeta {
  version?: number;
  id?: string;
  name?: string;
  displayName?: string;
  itemId?: number | null;
  allItemIds?: number[];
  orgColorId?: number | null;
  primaryColor?: string | null;
  goggleType?: string | null;
  sound?: string | null;
  rig?: CharacterRigMeta;
  textures?: {
    body?: string | null;
    face?: string | null;
    faceMode?: string | null;
  };
  animations?: {
    bundleHash?: string | null;
    url?: string | null;
    clips?: string[];
    owners?: Record<string, string>;
  };
  source?: unknown;
}
