import type {
  CharacterCatalog,
  CharacterCatalogEntry,
  CharacterCatalogStatus,
} from "../types";

export const CHARACTER_CATALOG_URL = "/assets/characters/index.json";
export const CHARACTER_STORAGE_KEY = "kart-rider-remake.menu-character.v1";
export const DEFAULT_CHARACTER_ID = "dao";

type SelectableCharacter = CharacterCatalogEntry & {
  status: "exported";
  modelUrl: string;
};

const VALID_STATUSES = new Set<CharacterCatalogStatus>([
  "exported",
  "assets_only",
  "missing_model",
  "unsupported",
]);

export const LEGACY_DAO_ENTRY: CharacterCatalogEntry = {
  id: "dao",
  name: "dao",
  displayName: "dao",
  itemId: null,
  status: "exported",
  reason: null,
  orgColorId: null,
  primaryColor: null,
  goggleType: null,
  sound: null,
  isDefaultStarter: true,
  isClassicBase: false,
  modelUrl: "/assets/characters/dao/dao.gltf",
  metaUrl: null,
  animationsUrl: null,
  previewUrl: null,
};

function asString(value: unknown): string | null {
  return typeof value === "string" ? value.trim() || null : null;
}

function asNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function parseCharacterCatalogEntry(raw: unknown): CharacterCatalogEntry | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const id = asString(record.id);
  const status = record.status;
  if (
    !id ||
    typeof status !== "string" ||
    !VALID_STATUSES.has(status as CharacterCatalogStatus)
  ) {
    return null;
  }
  const name = asString(record.name) ?? id;
  const displayName = asString(record.displayName) ?? name;
  return {
    id,
    name,
    displayName,
    itemId: asNumber(record.itemId),
    status: status as CharacterCatalogStatus,
    reason: asString(record.reason),
    orgColorId: asNumber(record.orgColorId),
    primaryColor: asString(record.primaryColor),
    goggleType: asString(record.goggleType),
    sound: asString(record.sound),
    isDefaultStarter: record.isDefaultStarter === true,
    isClassicBase: record.isClassicBase === true,
    modelUrl: asString(record.modelUrl),
    metaUrl: asString(record.metaUrl),
    animationsUrl: asString(record.animationsUrl),
    previewUrl: asString(record.previewUrl),
  };
}

export function parseCharacterCatalog(raw: unknown): CharacterCatalog {
  if (!raw || typeof raw !== "object") {
    throw new Error("人物目录 index.json 格式无效：根节点不是对象");
  }
  const record = raw as Record<string, unknown>;
  if (!Array.isArray(record.characters)) {
    throw new Error("人物目录 index.json 格式无效：缺少 characters 数组");
  }
  const characters: CharacterCatalogEntry[] = [];
  const ids = new Set<string>();
  for (const item of record.characters) {
    const parsed = parseCharacterCatalogEntry(item);
    if (!parsed) continue;
    if (ids.has(parsed.id)) throw new Error(`人物目录包含重复编号 ${parsed.id}`);
    ids.add(parsed.id);
    characters.push(parsed);
  }
  const rawStats = (
    record.stats && typeof record.stats === "object" ? record.stats : {}
  ) as Record<string, unknown>;
  return {
    version: asNumber(record.version) ?? 1,
    source: asString(record.source) ?? "",
    defaultCharacterId: asString(record.defaultCharacterId) ?? DEFAULT_CHARACTER_ID,
    stats: {
      catalog: asNumber(rawStats.catalog) ?? characters.length,
      exported:
        asNumber(rawStats.exported) ??
        characters.filter((entry) => entry.status === "exported").length,
      missingModel:
        asNumber(rawStats.missingModel) ??
        characters.filter((entry) => entry.status === "missing_model").length,
      assetsOnly:
        asNumber(rawStats.assetsOnly) ??
        characters.filter((entry) => entry.status === "assets_only").length,
      unsupported:
        asNumber(rawStats.unsupported) ??
        characters.filter((entry) => entry.status === "unsupported").length,
    },
    characters,
  };
}

export function isSelectableCharacter(
  entry: CharacterCatalogEntry | null | undefined,
): entry is SelectableCharacter {
  return Boolean(entry && entry.status === "exported" && entry.modelUrl);
}

export function getSelectableCharacters(
  catalog: CharacterCatalog,
): SelectableCharacter[] {
  return catalog.characters.filter(isSelectableCharacter);
}

export function resolveDefaultCharacterId(
  characters: readonly CharacterCatalogEntry[],
  preferredId = DEFAULT_CHARACTER_ID,
): string {
  const selectable = characters.filter(isSelectableCharacter);
  if (selectable.some((entry) => entry.id === preferredId)) {
    return preferredId;
  }
  if (selectable.some((entry) => entry.id === DEFAULT_CHARACTER_ID)) {
    return DEFAULT_CHARACTER_ID;
  }
  return selectable[0]?.id ?? "";
}

export function readPersistedCharacterId(
  characters: readonly CharacterCatalogEntry[],
  storage?: Pick<Storage, "getItem"> | null,
  preferredDefault = DEFAULT_CHARACTER_ID,
): string {
  const fallback = resolveDefaultCharacterId(characters, preferredDefault);
  try {
    const store = storage === undefined ? globalThis.localStorage : storage;
    const saved = store?.getItem(CHARACTER_STORAGE_KEY);
    if (
      saved &&
      characters.some((entry) => entry.id === saved && isSelectableCharacter(entry))
    ) {
      return saved;
    }
  } catch {
    return fallback;
  }
  return fallback;
}

export function writePersistedCharacterId(
  characterId: string,
  storage?: Pick<Storage, "setItem"> | null,
): void {
  try {
    const store = storage === undefined ? globalThis.localStorage : storage;
    store?.setItem(CHARACTER_STORAGE_KEY, characterId);
  } catch {
    // Private browsing or quota errors keep selection in memory.
  }
}

export function createLegacyDaoCatalog(): CharacterCatalog {
  return {
    version: 1,
    source: "legacy-dao-fallback",
    defaultCharacterId: DEFAULT_CHARACTER_ID,
    stats: {
      catalog: 1,
      exported: 1,
      missingModel: 0,
      assetsOnly: 0,
      unsupported: 0,
    },
    characters: [{ ...LEGACY_DAO_ENTRY }],
  };
}

export async function loadCharacterCatalog(
  url = CHARACTER_CATALOG_URL,
  fetchImpl: typeof fetch = fetch,
): Promise<CharacterCatalog> {
  const response = await fetchImpl(url);
  const contentType = response.headers.get("content-type") ?? "";
  if (!response.ok || contentType.includes("text/html")) {
    throw new Error(`无法读取人物目录 (${url}, HTTP ${response.status})`);
  }
  let raw: unknown;
  try {
    raw = await response.json();
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`人物目录解析失败 (${url}): ${detail}`);
  }
  return parseCharacterCatalog(raw);
}
