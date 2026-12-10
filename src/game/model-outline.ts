import {
  FrontSide,
  LessDepth,
  Mesh,
  MeshBasicMaterial,
  type Material,
  type Object3D,
  SkinnedMesh,
  Vector2,
} from "three";

/**
 * GF3044 draws a thin dark rim around its toon kart/rider meshes. The
 * measured rim at 960x720 and 1024x768 is 1-2 CSS px, so keep the first
 * implementation in screen space instead of inflating geometry in world
 * units. Rendering only visible front faces avoids the black patches a
 * back-face shell produces on single-sided hair cards. The pass applies only
 * to opaque model meshes; track geometry, exhaust effects and translucent
 * overlays keep their existing look.
 */
export const MODEL_OUTLINE_WIDTH_CSS_PX = 1.5;

const viewportResolution = new Vector2(1, 1);

/**
 * The race camera follows window.innerWidth/innerHeight. Preview surfaces
 * pass their own resolution to addModelOutlines().
 */
export function setModelOutlineViewport(width: number, height: number) {
  if (!(width > 0) || !(height > 0)) return;
  viewportResolution.set(width, height);
}

export function modelOutlinesEnabled(): boolean {
  if (typeof location === "undefined") return true;
  const value = new URLSearchParams(location.search).get("gf3044ModelOutline");
  return value !== "0" && value !== "false";
}

interface ModelOutlineOptions {
  /** Override the 1.5 CSS px measured from the GF3044 captures. */
  width?: number;
  /** Preview renderers use their host size instead of the race viewport. */
  resolution?: Vector2;
  /** Restrict outlines to models whose native rim has been verified. */
  scope?: ModelOutlineScope;
}

export interface ModelOutlineScope {
  kind: "kart" | "character";
  id: string;
}

// The first WebGL release only claims the models that have a native GF3044
// close-up in work/playtests/outline-evidence or docs/playtests. Other karts
// and characters keep their pre-change rendering until their own capture is
// compared, as requested by the product acceptance criteria.
const VERIFIED_KART_OUTLINES = new Set([
  "cotton1",
  "cotton6",
  "practiceR4",
  "stingRayV1",
]);
const VERIFIED_CHARACTER_OUTLINES = new Set(["bazzi", "bongyeom", "dao"]);

export function modelOutlineSupported(scope: ModelOutlineScope): boolean {
  return scope.kind === "kart"
    ? VERIFIED_KART_OUTLINES.has(scope.id)
    : VERIFIED_CHARACTER_OUTLINES.has(scope.id);
}

class ModelOutlineMaterial extends MeshBasicMaterial {
  outlineWidth: number;
  outlineResolution: Vector2;

  constructor(width: number, resolution: Vector2) {
    super({
      color: 0x000000,
      side: FrontSide,
      depthFunc: LessDepth,
      depthWrite: false,
      toneMapped: false,
      polygonOffset: false,
    });
    this.name = "model-outline";
    this.outlineWidth = width;
    this.outlineResolution = resolution;
    this.userData = { role: "model-outline" };
  }

  override onBeforeCompile(shader: {
    uniforms: Record<string, { value: unknown }>;
    vertexShader: string;
  }) {
    shader.uniforms.uOutlineWidth = { value: this.outlineWidth };
    shader.uniforms.uOutlineResolution = { value: this.outlineResolution };
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        "#include <common>\nuniform float uOutlineWidth;\nuniform vec2 uOutlineResolution;",
      )
      .replace(
        "#include <project_vertex>",
        `#ifndef USE_SKINNING
  #include <beginnormal_vertex>
  vec3 outlineNormal = normalize( normalMatrix * objectNormal );
#else
  vec3 outlineNormal = normalize( transformedNormal );
#endif
#include <project_vertex>
gl_Position.z += 0.005 * gl_Position.w;
gl_Position.xy += outlineNormal.xy * ( uOutlineWidth * 2.0 / uOutlineResolution ) * gl_Position.w;`,
      );
  }

  override customProgramCacheKey() {
    return "gf3044-model-outline-v2";
  }

  override copy(source: this): this {
    super.copy(source);
    this.outlineWidth = source.outlineWidth;
    this.outlineResolution = source.outlineResolution;
    return this;
  }
}

function isOpaqueModelMaterial(material: Material | undefined): boolean {
  if (!material) return false;
  if (material.userData?.role !== undefined) return false;
  if (material.transparent || material.opacity < 0.999) return false;
  return true;
}

function canOutline(mesh: Mesh): boolean {
  if (mesh.userData.outline === true || mesh.userData.role !== undefined) return false;
  if (!mesh.geometry.getAttribute("normal")) return false;
  const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  return materials.length > 0 && materials.every(isOpaqueModelMaterial);
}

/**
 * Add a front-face, screen-space expanded shell to every opaque toon mesh in
 * `root`. Returns the generated outline meshes so callers can account for
 * them (debug output, tests, render-order audits).
 */
export function addModelOutlines(
  root: Object3D,
  options: ModelOutlineOptions = {},
): Mesh[] {
  if (!modelOutlinesEnabled()) return [];

  const width = options.width ?? MODEL_OUTLINE_WIDTH_CSS_PX;
  const resolution = options.resolution ?? viewportResolution;
  if (options.scope && !modelOutlineSupported(options.scope)) return [];
  const targets: Mesh[] = [];
  root.traverse((object) => {
    if (object instanceof Mesh && canOutline(object)) targets.push(object);
  });

  const outlines: Mesh[] = [];
  for (const mesh of targets) {
    const material = new ModelOutlineMaterial(width, resolution);
    let outline: Mesh;
    if (mesh instanceof SkinnedMesh) {
      const skinned = new SkinnedMesh(mesh.geometry, material);
      skinned.bindMode = mesh.bindMode;
      skinned.bindMatrix.copy(mesh.bindMatrix);
      skinned.bindMatrixInverse.copy(mesh.bindMatrixInverse);
      skinned.skeleton = mesh.skeleton;
      skinned.morphTargetDictionary = mesh.morphTargetDictionary;
      skinned.morphTargetInfluences = mesh.morphTargetInfluences;
      outline = skinned;
    } else {
      outline = new Mesh(mesh.geometry, material);
    }
    outline.name = `${mesh.name || "mesh"}-outline`;
    outline.userData = { role: "model-outline", outline: true };
    outline.frustumCulled = false;
    outline.renderOrder = 10;
    outline.raycast = () => {};
    mesh.add(outline);
    outlines.push(outline);
  }
  return outlines;
}
