/** Host bridge for the shared WASM scene and per-substep event records. */
const TRIANGLE_BYTES = 64;
const EVENT_BYTES = 8;
const eventKinds = ["collision", "landing", "boost"] as const;

type Vec3 = readonly [number, number, number];

export interface Gf3044SceneTriangle {
  vertices: readonly [Vec3, Vec3, Vec3];
  normal: Vec3;
  surface: number;
  objectType: number;
  stroke: number;
}

export interface Gf3044CoreEvent {
  kind: (typeof eventKinds)[number];
  step: number;
}

export function gf3044Export(exports: WebAssembly.Exports, name: string) {
  const fn = exports[name];
  if (typeof fn !== "function") throw new Error(`GF3044 core export missing: ${name}`);
  return fn as (...args: number[]) => number;
}

function checkRegion(memory: DataView, ptr: number, length: number) {
  if (ptr < 0 || ptr % 4 !== 0 || length > memory.byteLength - ptr) {
    throw new RangeError(`GF3044 core region outside memory (${ptr}, ${length})`);
  }
}

export class Gf3044CoreIo {
  private readonly sceneCount;
  private readonly sceneCommit;
  private readonly triangleAt;
  private readonly observeEvents;
  private readonly eventOffset;
  readonly sceneStagingOffset: number;
  readonly sceneCapacity: number;

  constructor(private readonly memory: DataView, exports: WebAssembly.Exports) {
    this.sceneStagingOffset = gf3044Export(exports, "gf3044CoreSceneStagingOffset")();
    this.sceneCapacity = gf3044Export(exports, "gf3044CoreSceneCapacity")();
    this.sceneCount = gf3044Export(exports, "gf3044CoreSceneCount");
    this.sceneCommit = gf3044Export(exports, "gf3044CoreSceneCommit");
    this.triangleAt = gf3044Export(exports, "gf3044CoreSceneTriangleAt");
    this.observeEvents = gf3044Export(exports, "gf3044CoreObserveEvents");
    this.eventOffset = gf3044Export(exports, "gf3044CoreEventOffset");
    checkRegion(memory, this.sceneStagingOffset, this.sceneCapacity * TRIANGLE_BYTES);
  }

  uploadScene(triangles: readonly Gf3044SceneTriangle[]): void {
    if (triangles.length > this.sceneCapacity) throw new RangeError("GF3044 scene capacity exceeded");
    const memory = this.memory;
    let ptr = this.sceneStagingOffset;
    for (const triangle of triangles) {
      if (triangle.vertices.length !== 3) throw new RangeError("GF3044 triangle needs three vertices");
      for (const vector of [...triangle.vertices, triangle.normal]) {
        if (vector.length !== 3) throw new RangeError("GF3044 scene vector needs three coordinates");
        for (const component of vector) {
          const value = Math.fround(component);
          if (!Number.isFinite(value)) throw new RangeError("GF3044 scene coordinate exceeds f32");
          memory.setFloat32(ptr, value, true);
          ptr += 4;
        }
      }
      for (const value of [triangle.surface, triangle.objectType, triangle.stroke]) {
        if (value !== (value | 0)) throw new RangeError("GF3044 scene metadata exceeds i32");
        memory.setInt32(ptr, value, true);
        ptr += 4;
      }
      memory.setInt32(ptr, 0, true);
      ptr += 4;
    }
    if (this.sceneCommit(this.sceneStagingOffset, triangles.length) !== triangles.length) {
      throw new Error("GF3044 scene commit rejected");
    }
  }

  readScene(): Gf3044SceneTriangle[] {
    return Array.from({ length: this.sceneCount() }, (_, index) => {
      const ptr = this.triangleAt(index);
      checkRegion(this.memory, ptr, TRIANGLE_BYTES);
      const f32 = (offset: number) => this.memory.getFloat32(ptr + offset, true);
      const vec3 = (offset: number): Vec3 => [f32(offset), f32(offset + 4), f32(offset + 8)];
      return {
        vertices: [vec3(0), vec3(12), vec3(24)],
        normal: vec3(36),
        surface: this.memory.getInt32(ptr + 48, true),
        objectType: this.memory.getInt32(ptr + 52, true),
        stroke: this.memory.getInt32(ptr + 56, true),
      };
    });
  }

  readStepEvents(ptr: number, step: number, signals: number): Gf3044CoreEvent[] {
    const count = this.observeEvents(ptr, step, signals);
    if (count < 0 || count > eventKinds.length) throw new RangeError("Invalid GF3044 event sample");
    if (count === 0) return [];
    const base = this.eventOffset(ptr);
    checkRegion(this.memory, base, count * EVENT_BYTES);
    return Array.from({ length: count }, (_, index) => {
      const offset = base + index * EVENT_BYTES;
      const kind = eventKinds[this.memory.getUint32(offset, true) - 1];
      if (!kind) throw new Error("Unknown GF3044 event kind");
      return { kind, step: this.memory.getUint32(offset + 4, true) };
    });
  }
}
