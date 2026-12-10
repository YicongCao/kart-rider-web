import {
  BufferAttribute,
  BufferGeometry,
  DataTexture,
  DoubleSide,
  DynamicDrawUsage,
  Group,
  Mesh,
  ShaderMaterial,
  Texture,
  Vector3,
} from "three";

/**
 * Persistent world-space drift skid marks (GF3044).
 *
 * Texture provenance and native calibration status are recorded in
 * docs/research/gf3044-drift-feel-audit/notes/01-skid-marks.md.
 */

export const SKID_MARK_TEXTURE_URL = "/assets/effects/skidmark-tireline.png";

export const SKID_MARK_TUNING = {
  /** Minimum body slip angle in radians (5°). */
  minSlipAngle: (5 * Math.PI) / 180,
  /** Minimum planar speed in m/s (15 km/h). */
  minPlanarSpeed: 15 / 3.6,
  /** Minimum forward travel between mark rows, in metres. */
  minSegmentLength: 0.12,
  /** Live segment cap; the oldest segment is overwritten first. */
  maxSegments: 4096,
  /** Racing seconds before a mark fades out completely. */
  fadeSeconds: 5.5,
  /** Maximum coverage before the texture and age attenuate it. */
  opacity: 0.55,
  /** Distance over which a run fades in/out at its exposed ends, in metres. */
  taperMeters: 0.35,
  /** Height above the sampled ground surface, in metres. */
  groundOffset: 0.08,
  /** World length mapped to one texture repeat along the mark. */
  textureRepeatMetres: 1.0,
} as const;

export interface SkidMarkEmissionState {
  drifting: boolean;
  grounded: boolean;
  planarSpeed: number;
  lateralSpeed: number;
  forwardSpeed: number;
  /** False on sand/ice/grass surfaces (see track-surface.ts). */
  allowOnSurface: boolean;
}

/** Proposal thresholds, see docs/research/gf3044-drift-feel-audit.md §1.2. */
export function skidMarkEmissionWanted(state: SkidMarkEmissionState): boolean {
  const slipAngle = Math.atan2(state.lateralSpeed, Math.max(0.5, Math.abs(state.forwardSpeed)));
  return (
    state.drifting &&
    state.grounded &&
    state.allowOnSurface &&
    state.planarSpeed >= SKID_MARK_TUNING.minPlanarSpeed &&
    Math.abs(slipAngle) >= SKID_MARK_TUNING.minSlipAngle
  );
}

export interface SkidMarkInspect {
  segments: number;
  capacity: number;
  emitted: number;
  maxAge: number;
  /** Minimum age fade before the per-run end taper is applied. */
  minAlpha: number;
  /** Minimum alpha actually written to the colour buffer (includes taper). */
  minVisibleAlpha: number;
}

const VERTICES_PER_SEGMENT = 4;
const INDICES_PER_SEGMENT = 6;
const TAPER_SEGMENTS = 3;

interface RecentSegment {
  slot: number;
  endMetres: number;
}

export class SkidMarks {
  readonly mesh: Mesh;

  private readonly geometry = new BufferGeometry();
  private readonly material: ShaderMaterial;
  private readonly groundHeight: (x: number, y: number, z: number) => number | null;
  private readonly positions: Float32Array;
  private readonly uvs: Float32Array;
  private readonly colors: Float32Array;
  private readonly tapers: Float32Array;
  private readonly ages: Float32Array;
  private readonly previous = Array.from({ length: 4 }, () => new Vector3());
  private readonly previousValid = [false, false, false, false];
  private readonly stripDistance = [0, 0];
  private readonly runStartMetres = [0, 0];
  private readonly runActive = [false, false];
  private readonly lastEndTaper = [0, 0];
  private readonly recent = [[], []] as RecentSegment[][];
  private readonly vertex = Array.from({ length: 4 }, () => new Vector3());
  private liveSegments = 0;
  private overwriteSlot = 0;
  private emittedSegments = 0;

  constructor(
    parent: Group,
    groundHeight: (x: number, y: number, z: number) => number | null,
    texture: Texture | null,
  ) {
    this.groundHeight = groundHeight;
    const capacity = SKID_MARK_TUNING.maxSegments;
    this.positions = new Float32Array(capacity * VERTICES_PER_SEGMENT * 3);
    this.uvs = new Float32Array(capacity * VERTICES_PER_SEGMENT * 2);
    this.colors = new Float32Array(capacity * VERTICES_PER_SEGMENT * 4).fill(1);
    this.tapers = new Float32Array(capacity * VERTICES_PER_SEGMENT).fill(1);
    this.ages = new Float32Array(capacity);
    const indices = new Uint32Array(capacity * INDICES_PER_SEGMENT);

    this.geometry.setAttribute(
      "position",
      new BufferAttribute(this.positions, 3).setUsage(DynamicDrawUsage),
    );
    this.geometry.setAttribute(
      "uv",
      new BufferAttribute(this.uvs, 2).setUsage(DynamicDrawUsage),
    );
    this.geometry.setAttribute(
      "color",
      new BufferAttribute(this.colors, 4).setUsage(DynamicDrawUsage),
    );
    this.geometry.setIndex(new BufferAttribute(indices, 1));
    this.geometry.setDrawRange(0, 0);

    if (!texture) {
      const fallback = new DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
      fallback.needsUpdate = true;
      texture = fallback;
    }

    this.material = new ShaderMaterial({
      uniforms: {
        map: { value: texture },
        opacity: { value: SKID_MARK_TUNING.opacity },
      },
      vertexColors: true,
      vertexShader: `
        varying vec2 vUv;
        varying vec4 vColor;
        #include <fog_pars_vertex>
        void main() {
          vUv = uv;
          vColor = color;
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: `
        uniform sampler2D map;
        uniform float opacity;
        varying vec2 vUv;
        varying vec4 vColor;
        #include <fog_pars_fragment>
        void main() {
          vec4 texel = texture2D(map, vUv);
          float alpha = vColor.a * opacity * texel.a;
          if (alpha <= 0.0) discard;
          gl_FragColor = vec4(texel.rgb, alpha);
          #include <fog_fragment>
          #include <colorspace_fragment>
        }`,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
      side: DoubleSide,
      toneMapped: false,
    });

    this.mesh = new Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
    parent.add(this.mesh);
  }

  /**
   * Advances ages and appends mark rows. Pause semantics live in the caller:
   * tick() must not be called while paused or before the race starts.
   */
  tick(delta: number, emissionWanted: boolean, treads: readonly Vector3[] | null): void {
    this.age(delta);
    if (emissionWanted && treads && treads.length >= VERTICES_PER_SEGMENT) {
      this.emit(treads);
    } else {
      this.endRuns();
      for (let i = 0; i < this.previousValid.length; i++) {
        this.previousValid[i] = false;
      }
    }
  }

  clear(): void {
    this.liveSegments = 0;
    this.overwriteSlot = 0;
    this.stripDistance[0] = 0;
    this.stripDistance[1] = 0;
    this.runStartMetres[0] = 0;
    this.runStartMetres[1] = 0;
    this.runActive[0] = false;
    this.runActive[1] = false;
    this.lastEndTaper[0] = 0;
    this.lastEndTaper[1] = 0;
    this.recent[0].length = 0;
    this.recent[1].length = 0;
    this.tapers.fill(1);
    for (let i = 0; i < this.previousValid.length; i++) {
      this.previousValid[i] = false;
    }
    this.geometry.setDrawRange(0, 0);
  }

  dispose(): void {
    this.geometry.dispose();
    const map = this.material.uniforms.map.value as Texture | null;
    map?.dispose();
    this.material.dispose();
  }

  inspect(): SkidMarkInspect {
    let maxAge = 0;
    let minAlpha = 1;
    let minVisibleAlpha = 1;
    for (let segment = 0; segment < this.liveSegments; segment++) {
      maxAge = Math.max(maxAge, this.ages[segment]);
      minAlpha = Math.min(minAlpha, this.ageAlpha(this.ages[segment]));
      for (let vertex = 0; vertex < VERTICES_PER_SEGMENT; vertex++) {
        minVisibleAlpha = Math.min(
          minVisibleAlpha,
          this.colors[(segment * VERTICES_PER_SEGMENT + vertex) * 4 + 3],
        );
      }
    }
    return {
      segments: this.liveSegments,
      capacity: SKID_MARK_TUNING.maxSegments,
      emitted: this.emittedSegments,
      maxAge,
      minAlpha,
      minVisibleAlpha,
    };
  }

  hasSegmentNear(x: number, z: number, radius: number): boolean {
    const radiusSquared = radius * radius;
    for (let segment = 0; segment < this.liveSegments; segment++) {
      const base = segment * VERTICES_PER_SEGMENT * 3;
      const centerX =
        (this.positions[base] + this.positions[base + 3] + this.positions[base + 6] + this.positions[base + 9]) / 4;
      const centerZ =
        (this.positions[base + 2] + this.positions[base + 5] + this.positions[base + 8] + this.positions[base + 11]) / 4;
      const dx = centerX - x;
      const dz = centerZ - z;
      if (dx * dx + dz * dz <= radiusSquared) {
        return true;
      }
    }
    return false;
  }

  /** Minimum (vertex y − sampled ground) across live segments, or null. */
  minGroundClearance(): number | null {
    let minimum = Infinity;
    for (let segment = 0; segment < this.liveSegments; segment++) {
      for (let vertex = 0; vertex < VERTICES_PER_SEGMENT; vertex++) {
        const offset = (segment * VERTICES_PER_SEGMENT + vertex) * 3;
        const x = this.positions[offset];
        const y = this.positions[offset + 1];
        const z = this.positions[offset + 2];
        const height = this.groundHeight(x, y, z);
        if (height === null) {
          continue;
        }
        minimum = Math.min(minimum, y - height);
      }
    }
    return Number.isFinite(minimum) ? minimum : null;
  }

  private age(delta: number): void {
    if (delta <= 0 || this.liveSegments === 0) {
      return;
    }
    for (let segment = 0; segment < this.liveSegments; segment++) {
      this.ages[segment] += delta;
      const alpha = this.ageAlpha(this.ages[segment]);
      for (let vertex = 0; vertex < VERTICES_PER_SEGMENT; vertex++) {
        const vertexIndex = segment * VERTICES_PER_SEGMENT + vertex;
        this.colors[vertexIndex * 4 + 3] = alpha * this.tapers[vertexIndex];
      }
    }
    (this.geometry.getAttribute("color") as BufferAttribute).needsUpdate = true;
  }

  private emit(treads: readonly Vector3[]): void {
    if (!this.previousValid[0]) {
      this.startRun();
      this.remember(treads);
      return;
    }
    const travel = this.previous[0].distanceTo(treads[0]);
    if (travel < SKID_MARK_TUNING.minSegmentLength) {
      return;
    }
    for (let side = 0; side < 2; side++) {
      const inner = side * 2;
      const outer = inner + 1;
      const start = this.stripDistance[side] / SKID_MARK_TUNING.textureRepeatMetres;
      this.stripDistance[side] += travel;
      const end = this.stripDistance[side] / SKID_MARK_TUNING.textureRepeatMetres;
      const endMetres = this.stripDistance[side];
      const endTaper = this.headTaper(side, endMetres);
      const slot = this.appendSegment(
        treads,
        inner,
        outer,
        start,
        end,
        this.lastEndTaper[side],
        endTaper,
      );
      this.lastEndTaper[side] = endTaper;
      this.recent[side].push({ slot, endMetres });
      if (this.recent[side].length > TAPER_SEGMENTS) {
        this.recent[side].shift();
      }
    }
    this.remember(treads);
  }

  private startRun(): void {
    for (let side = 0; side < 2; side++) {
      this.runActive[side] = true;
      this.runStartMetres[side] = this.stripDistance[side];
      this.lastEndTaper[side] = 0;
      this.recent[side].length = 0;
    }
  }

  private endRuns(): void {
    for (let side = 0; side < 2; side++) {
      if (!this.runActive[side]) {
        continue;
      }
      const recent = this.recent[side];
      if (recent.length === 0) {
        this.runActive[side] = false;
        continue;
      }
      const lastEnd = recent[recent.length - 1].endMetres;
      const taperMeters = SKID_MARK_TUNING.taperMeters;
      for (let index = 0; index < recent.length; index++) {
        const segment = recent[index];
        const distanceFromEnd = lastEnd - segment.endMetres;
        const taper = Math.min(1, Math.max(0, distanceFromEnd / taperMeters));
        this.setVertexTaper(segment.slot, 1, taper);
        this.setVertexTaper(segment.slot, 3, taper);
        const next = recent[index + 1];
        if (next) {
          // The next quad's start row is at the same world position.
          this.setVertexTaper(next.slot, 0, taper);
          this.setVertexTaper(next.slot, 2, taper);
        }
      }
      this.runActive[side] = false;
    }
  }

  private headTaper(side: number, distance: number): number {
    const runDistance = Math.max(0, distance - this.runStartMetres[side]);
    return Math.min(1, runDistance / SKID_MARK_TUNING.taperMeters);
  }

  private ageAlpha(age: number): number {
    return Math.max(0, 1 - age / SKID_MARK_TUNING.fadeSeconds);
  }

  private remember(treads: readonly Vector3[]): void {
    for (let i = 0; i < this.previous.length; i++) {
      this.previous[i].copy(treads[i]);
      this.previousValid[i] = true;
    }
  }

  private appendSegment(
    treads: readonly Vector3[],
    inner: number,
    outer: number,
    vStart: number,
    vEnd: number,
    startTaper: number,
    endTaper: number,
  ): number {
    let slot: number;
    if (this.liveSegments < SKID_MARK_TUNING.maxSegments) {
      slot = this.liveSegments;
      this.liveSegments += 1;
    } else {
      slot = this.overwriteSlot;
      this.overwriteSlot = (this.overwriteSlot + 1) % SKID_MARK_TUNING.maxSegments;
    }
    this.ages[slot] = 0;
    this.emittedSegments += 1;
    this.clampVertex(this.previous[inner], this.vertex[0]);
    this.clampVertex(treads[inner], this.vertex[1]);
    this.clampVertex(this.previous[outer], this.vertex[2]);
    this.clampVertex(treads[outer], this.vertex[3]);
    const vertexU = [vStart, vEnd, vStart, vEnd];
    const vertexV = [0, 0, 1, 1];
    for (let vertex = 0; vertex < VERTICES_PER_SEGMENT; vertex++) {
      this.vertex[vertex].toArray(this.positions, (slot * VERTICES_PER_SEGMENT + vertex) * 3);
      const color = (slot * VERTICES_PER_SEGMENT + vertex) * 4;
      this.colors[color] = 1;
      this.colors[color + 1] = 1;
      this.colors[color + 2] = 1;
      const vertexIndex = slot * VERTICES_PER_SEGMENT + vertex;
      const taper = vertex === 1 || vertex === 3 ? endTaper : startTaper;
      this.tapers[vertexIndex] = taper;
      this.colors[color + 3] = this.ageAlpha(this.ages[slot]) * taper;
      const uv = (slot * VERTICES_PER_SEGMENT + vertex) * 2;
      this.uvs[uv] = vertexU[vertex];
      this.uvs[uv + 1] = vertexV[vertex];
    }
    const base = slot * VERTICES_PER_SEGMENT;
    const indexBase = slot * INDICES_PER_SEGMENT;
    const quad = [base, base + 1, base + 2, base + 2, base + 1, base + 3];
    const index = this.geometry.getIndex() as BufferAttribute;
    for (let i = 0; i < quad.length; i++) {
      index.setX(indexBase + i, quad[i]);
    }
    index.needsUpdate = true;
    (this.geometry.getAttribute("position") as BufferAttribute).needsUpdate = true;
    (this.geometry.getAttribute("uv") as BufferAttribute).needsUpdate = true;
    (this.geometry.getAttribute("color") as BufferAttribute).needsUpdate = true;
    this.geometry.setDrawRange(0, this.liveSegments * INDICES_PER_SEGMENT);
    return slot;
  }

  private setVertexTaper(slot: number, vertex: number, taper: number): void {
    const vertexIndex = slot * VERTICES_PER_SEGMENT + vertex;
    this.tapers[vertexIndex] = Math.min(this.tapers[vertexIndex], taper);
    this.colors[vertexIndex * 4 + 3] = this.ageAlpha(this.ages[slot]) * this.tapers[vertexIndex];
    (this.geometry.getAttribute("color") as BufferAttribute).needsUpdate = true;
  }

  private clampVertex(source: Vector3, target: Vector3): void {
    target.copy(source);
    const height = this.groundHeight(source.x, source.y, source.z);
    if (height !== null) {
      target.y = height + SKID_MARK_TUNING.groundOffset;
    }
  }
}
