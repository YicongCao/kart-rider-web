import type { RoadDescriptor, RoadMeshRef } from "./track-road-extraction";
export declare function roadSurface(descriptor: RoadDescriptor): string | undefined;
export declare function roadRail(descriptor: RoadDescriptor): string | undefined;
export declare function roadSound(descriptor: RoadDescriptor): string | undefined;
export declare function isMovableRoad(descriptor: RoadDescriptor): boolean;
/** Check surface names whose letters also encode physical parameters. */
export declare function roadSurfaceIssue(surface: string): string | undefined;
/** Descriptors with unproven fields remain visible but cannot drive collision. */
export declare function roadDescriptorIssue(descriptor: RoadDescriptor, permitMovable?: boolean): string | undefined;
export declare function staticRoadIssue(descriptor: RoadDescriptor): string | undefined;
/** A movable road needs a supported ancestor and a PRS controller on its path. */
export declare function movingRoadIssue(descriptor: RoadDescriptor, mesh: RoadMeshRef): string | undefined;
export declare function anyRoadIssue(descriptor: RoadDescriptor, mesh: RoadMeshRef): string | undefined;
