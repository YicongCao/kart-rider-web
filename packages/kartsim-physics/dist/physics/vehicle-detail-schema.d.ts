export interface VehicleDetailField {
    key: string;
    label: string;
    group: string;
    type: 'number' | 'boolean' | 'string';
    integer?: boolean;
    min?: number;
    max?: number;
    unit?: string;
}
export declare const VEHICLE_PHYSICS_FIELDS: VehicleDetailField[];
export declare const VEHICLE_METADATA_FIELDS: VehicleDetailField[];
