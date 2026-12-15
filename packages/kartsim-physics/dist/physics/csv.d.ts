import { type KartField } from "./fields";
export interface KartSpecRow {
    source: string;
    values: Partial<Record<KartField, number>>;
}
export declare function vehicleId(raw: string): number;
export declare function speedType(raw: number): string;
/** Parse the captured CSV with the same numeric types and table constraints as `qw`. */
export declare function parseKartSpecCsv(csv: string): Map<string, KartSpecRow>;
