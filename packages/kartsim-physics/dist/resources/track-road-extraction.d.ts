/** Extract the road mesh hierarchy carried by a track.1s scene. */
export type ModelVector3 = [number, number, number];
export interface RoadXmlNode {
    name: string;
    text: string;
    children: RoadXmlNode[];
    attributes: Array<{
        name: string;
        value: string;
    }>;
}
export interface ModelOccurrence<Value = unknown> {
    value: Value;
    encoding?: string;
}
export interface TextureSlot {
    kind: string;
    propertyOccurrence?: ModelOccurrence<RoadXmlNode>;
}
export interface RoadVertexData {
    positions?: ModelVector3[];
    indices: number[];
    uvs: number[][][];
}
export interface RoadModelNode {
    name: string;
    className: string;
    children: RoadModelNode[];
    transform: ModelVector3[];
    position: ModelVector3;
    scale: ModelVector3;
    slots: unknown[];
    slotOccurrences: Array<ModelOccurrence | undefined>;
    vertexData?: RoadVertexData;
    rigidGeometry?: unknown;
}
export interface RoadMeshRef {
    node: RoadModelNode;
    parent?: RoadMeshRef;
}
export interface RoadDescriptor {
    texture: ModelOccurrence<TextureSlot>;
    property: ModelOccurrence<RoadXmlNode>;
    road: RoadXmlNode;
    declaredAt: RoadMeshRef;
}
export interface RoadCollisionPoint {
    x: number;
    y: number;
    z: number;
}
export interface RoadCollisionTriangle {
    a: RoadCollisionPoint;
    b: RoadCollisionPoint;
    c: RoadCollisionPoint;
    normal: RoadCollisionPoint;
    auxiliaryDirection: RoadCollisionPoint;
    roadDescriptor: RoadDescriptor;
    origin: {
        mesh: RoadMeshRef;
        localIndices: number[];
    };
}
export interface RoadMeshStats {
    roadMeshCount: number;
    ownRoadMeshCount: number;
    expandedTriangleCount: number;
    registeredTriangleCount: number;
    admittedTriangleCount: number;
    deferredTriangleCount: number;
    reversedTriangleCount: number;
    roadMeshNames: string[];
}
export interface RoadExtraction {
    triangles: RoadCollisionTriangle[];
    deferredTriangles: RoadCollisionTriangle[];
    issues: Array<{
        descriptor: RoadDescriptor;
        mesh: RoadMeshRef;
        reason: string;
    }>;
    descriptorUses: Array<{
        descriptor: RoadDescriptor;
        mesh: RoadMeshRef;
    }>;
    stats: RoadMeshStats;
}
/** Walks each model node, inheriting the nearest road declaration and cull mode. */
export declare function extractTrackRoads(root: RoadModelNode, descriptorIssue: (descriptor: RoadDescriptor) => string | undefined, roadExtent?: number, consistentUvTangents?: boolean): RoadExtraction;
