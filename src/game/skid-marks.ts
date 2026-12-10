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
 * Evidence: docs/research/gf3044-drift-feel-audit.md §1. The original skid
 * texture comes from GF3044 theme_00000.rho5 `theme/common/texture/tire.dds`;
 * see docs/asset-provenance.md. The stored PNG stays a faithful copy of the
 * original payload and is tinted white at render time.
 *
 * Pending P3-A calibration: the original SkidMarkManager thresholds, lifetime
 * and texture binding are not statically recoverable, so the constants below
 * are proposal defaults.
 */

export const SKID_MARK_TEXTURE_URL = "/assets/effects/skidmark-tire.png";

export const SKID_MARK_TUNING = {
  /** Minimum body slip angle in radians (5°). */
  minSlipAngle: (5 * Math.PI) / 180,
  /** Minimum planar speed in m/s (15 km/h). */
  minPlanarSpeed: 15 / 3.6,
  /** Minimum forward travel between mark rows, in metres. */
  minSegmentLength: 0.12,
  /** Live segment cap; the oldest segment is overwritten first. */
  maxSegments: 4096,
  /** Racing seconds before a mark reaches its floor alpha. */
  fadeSeconds: 20,
  /**
   * Alpha floor kept after the fade, so marks from previous laps remain
   * visible until the ring buffer evicts them.
   */
  minAlpha: 0.35,
  /** Height above the sampled ground surface, in metres. */
  groundOffset: 0.03,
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
  minAlpha: number;
}

const VERTICES_PER_SEGMENT = 4;
const INDICES_PER_SEGMENT = 6;

export class SkidMarks {
  readonly mesh: Mesh;

  private readonly geometry = new BufferGeometry();
  private readonly material: ShaderMaterial;
  private readonly groundHeight: (x: number, y: number, z: number) => number | null;
  private readonly positions: Float32Array;
  private readonly uvs: Float32Array;
  private readonly colors: Float32Array;
  private readonly ages: Float32Array;
  private readonly previous = Array.from({ length: 4 }, () => new Vector3());
  private readonly previousValid = [false, false, false, false];
  private readonly stripDistance = [0, 0];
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
      const white = new DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
      white.needsUpdate = true;
      texture = white;
    }

    this.material = new ShaderMaterial({
      uniforms: {
        map: { value: texture },
        opacity: { value: 1 },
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
          float luma = dot(texel.rgb, vec3(0.299, 0.587, 0.114));
          float ink = mix(0.3, 1.0, luma);
          gl_FragColor = vec4(vColor.rgb * ink, vColor.a * opacity);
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
    for (let segment = 0; segment < this.liveSegments; segment++) {
      maxAge = Math.max(maxAge, this.ages[segment]);
      minAlpha = Math.min(minAlpha, this.colors[segment * VERTICES_PER_SEGMENT * 4 + 3]);
    }
    return {
      segments: this.liveSegments,
      capacity: SKID_MARK_TUNING.maxSegments,
      emitted: this.emittedSegments,
      maxAge,
      minAlpha,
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
    const { fadeSeconds, minAlpha } = SKID_MARK_TUNING;
    for (let segment = 0; segment < this.liveSegments; segment++) {
      this.ages[segment] += delta;
      const alpha = Math.max(minAlpha, 1 - this.ages[segment] / fadeSeconds);
      for (let vertex = 0; vertex < VERTICES_PER_SEGMENT; vertex++) {
        this.colors[(segment * VERTICES_PER_SEGMENT + vertex) * 4 + 3] = alpha;
      }
    }
    (this.geometry.getAttribute("color") as BufferAttribute).needsUpdate = true;
  }

  private emit(treads: readonly Vector3[]): void {
    if (!this.previousValid[0]) {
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
      this.appendSegment(treads, inner, outer, start, end);
    }
    this.remember(treads);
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
  ): void {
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
    const vertexU = [0, 0, 1, 1];
    const vertexV = [vStart, vEnd, vStart, vEnd];
    for (let vertex = 0; vertex < VERTICES_PER_SEGMENT; vertex++) {
      this.vertex[vertex].toArray(this.positions, (slot * VERTICES_PER_SEGMENT + vertex) * 3);
      const color = (slot * VERTICES_PER_SEGMENT + vertex) * 4;
      this.colors[color] = 1;
      this.colors[color + 1] = 1;
      this.colors[color + 2] = 1;
      this.colors[color + 3] = 1;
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
  }

  private clampVertex(source: Vector3, target: Vector3): void {
    target.copy(source);
    const height = this.groundHeight(source.x, source.y, source.z);
    if (height !== null) {
      target.y = height + SKID_MARK_TUNING.groundOffset;
    }
  }
}
