import type { TrackInfo, TrackRecord } from "../types";
import { raceRecordKey, SPEED_CHANNEL_IDS, type SpeedChannelId } from "./kart-tuning";
import lapTable from "./gf3044-practice-laps.json" with { type: "json" };

const LEGACY_LAPS = 2;
const LEGACY_STORAGE_KEY = "kart-rider-remake.records.v1";
export const PRACTICE_RECORDS_KEY = "kart-rider-remake.records.v2";

export type PracticeRecords = Record<string, TrackRecord>;

const nativeLaps: Readonly<Record<string, number | null>> = lapTable.lapsByTrack;

export function practiceLapRule(trackId: string) {
  const native = nativeLaps[trackId] ?? null;
  return { laps: native ?? LEGACY_LAPS, native };
}

export function practiceRecordKey(trackId: string, channel: SpeedChannelId, laps: number) {
  return `${laps}/${raceRecordKey(trackId, channel)}`;
}

export function roomPracticeRecords(tracks: TrackInfo[], records: PracticeRecords): PracticeRecords {
  const room: PracticeRecords = {};
  for (const track of tracks) {
    const { laps } = practiceLapRule(track.id);
    for (const channel of SPEED_CHANNEL_IDS) {
      const record = records[practiceRecordKey(track.id, channel, laps)];
      if (record) room[raceRecordKey(track.id, channel)] = record;
    }
  }
  return room;
}

function readStorage(key: string): PracticeRecords | null {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? "null");
    if (value && typeof value === "object" && !Array.isArray(value)) return value as PracticeRecords;
  } catch {
    // Storage can be unavailable or contain an interrupted/corrupt save.
  }
  return null;
}

export function readPracticeRecords(): PracticeRecords {
  const current = readStorage(PRACTICE_RECORDS_KEY);
  if (current) return current;
  const legacy = readStorage(LEGACY_STORAGE_KEY) ?? {};
  // Historical races were always two laps, in every speed channel.
  return Object.fromEntries(Object.entries(legacy).map(([key, record]) => [`${LEGACY_LAPS}/${key}`, record]));
}

export function writePracticeRecords(records: PracticeRecords) {
  try {
    localStorage.setItem(PRACTICE_RECORDS_KEY, JSON.stringify(records));
  } catch {
    // Continue to show the in-memory records when persistent storage is unavailable.
  }
}
