import type {
  KartCatalog,
  KartCatalogEntry,
  KartCatalogStatus,
  KartMeta,
} from "../types";

export const KART_CATALOG_URL = "/assets/karts/index.json";

const VALID_STATUSES = new Set<KartCatalogStatus>([
  "exported",
  "assets_only",
  "missing_model",
  "unsupported",
]);

export const LEGACY_COTTON1_ENTRY: KartCatalogEntry = {
  id: "cotton1",
  name: "cotton1",
  displayName: "棉花糖 C1",
  itemId: 11,
  status: "exported",
  reason: null,
  grade: 1,
  engineGrade: 1,
  kartType: 2,
  subCat: 1,
  orgColorId: 4,
  baseKart: null,
  addonId: null,
  hideChar: false,
  linkCharacterId: null,
  modelUrl: "/assets/karts/cotton1/kart.gltf",
  metaUrl: "/assets/karts/cotton1/kart_meta.json",
};

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

function asNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function asLinkCharacterId(value: unknown): string | number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim().length > 0) return value;
  return null;
}

export function parseKartCatalogEntry(raw: unknown): KartCatalogEntry | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const id = asString(record.id);
  const status = record.status;
  if (!id || typeof status !== "string" || !VALID_STATUSES.has(status as KartCatalogStatus)) {
    return null;
  }
  const name = asString(record.name) ?? id;
  const displayName = asString(record.displayName) ?? name;
  return {
    id,
    name,
    displayName,
    itemId: asNumber(record.itemId),
    status: status as KartCatalogStatus,
    reason: asString(record.reason),
    grade: asNumber(record.grade),
    engineGrade: asNumber(record.engineGrade),
    kartType: asNumber(record.kartType),
    subCat: asNumber(record.subCat),
    orgColorId: asNumber(record.orgColorId),
    baseKart: asString(record.baseKart),
    addonId: asString(record.addonId),
    hideChar: Boolean(record.hideChar),
    linkCharacterId: asLinkCharacterId(record.linkCharacterId),
    modelUrl: asString(record.modelUrl),
    metaUrl: asString(record.metaUrl),
    ...(typeof record.hasAnimationFile === "boolean" && { hasAnimationFile: record.hasAnimationFile }),
  };
}

export function parseKartCatalog(raw: unknown): KartCatalog {
  if (!raw || typeof raw !== "object") {
    throw new Error("车辆目录 index.json 格式无效：根节点不是对象");
  }
  const record = raw as Record<string, unknown>;
  if (!Array.isArray(record.karts)) {
    throw new Error("车辆目录 index.json 格式无效：缺少 karts 数组");
  }
  const karts: KartCatalogEntry[] = [];
  for (const item of record.karts) {
    const parsed = parseKartCatalogEntry(item);
    if (parsed) karts.push(parsed);
  }
  const rawStats = (record.stats && typeof record.stats === "object"
    ? record.stats
    : {}) as Record<string, unknown>;
  return {
    version: asNumber(record.version) ?? 1,
    source: asString(record.source) ?? "",
    stats: {
      catalog: asNumber(rawStats.catalog) ?? karts.length,
      exported:
        asNumber(rawStats.exported) ??
        karts.filter((entry) => entry.status === "exported").length,
      missingModel:
        asNumber(rawStats.missingModel) ??
        karts.filter((entry) => entry.status === "missing_model").length,
      assetsOnly:
        asNumber(rawStats.assetsOnly) ??
        karts.filter((entry) => entry.status === "assets_only").length,
    },
    karts,
  };
}

export function isSelectableKart(entry: KartCatalogEntry | null | undefined): entry is KartCatalogEntry {
  return Boolean(entry && entry.status === "exported" && entry.modelUrl);
}

export function getSelectableKarts(catalog: KartCatalog): KartCatalogEntry[] {
  return catalog.karts.filter((entry) => isSelectableKart(entry));
}

export function deriveKartAnimationsUrl(modelUrl: string): string {
  const queryIndex = modelUrl.indexOf("?");
  const cleanPath = queryIndex >= 0 ? modelUrl.slice(0, queryIndex) : modelUrl;
  const slashIndex = cleanPath.lastIndexOf("/");
  const baseDir = slashIndex >= 0 ? cleanPath.slice(0, slashIndex + 1) : "/";
  return `${baseDir}kart_animations.json`;
}

export function isKnownStaticKart(meta: KartMeta | null): boolean {
  const states = meta?.transform?.states;
  return Array.isArray(meta?.animations) && meta.animations.length === 0 &&
    meta.transform?.enabled === false && states != null && Object.keys(states).length === 0;
}

export function createLegacyCotton1Catalog(): KartCatalog {
  return {
    version: 1,
    source: "legacy-cotton1-fallback",
    stats: {
      catalog: 1,
      exported: 1,
      missingModel: 0,
      assetsOnly: 0,
    },
    karts: [{ ...LEGACY_COTTON1_ENTRY }],
  };
}

export async function loadKartCatalog(
  url = KART_CATALOG_URL,
  fetchImpl: typeof fetch = fetch,
): Promise<KartCatalog> {
  const response = await fetchImpl(url);
  const contentType = response.headers.get("content-type") ?? "";
  if (response.status === 404 || (response.ok && contentType.includes("text/html"))) {
    console.warn(`[KartCatalog] ${url} not found; using legacy cotton1 entry.`);
    return createLegacyCotton1Catalog();
  }
  if (!response.ok) {
    throw new Error(`无法读取车辆目录 (${url}, HTTP ${response.status})`);
  }
  let raw: unknown;
  try {
    raw = await response.json();
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`车辆目录解析失败 (${url}): ${detail}`);
  }
  return parseKartCatalog(raw);
}
