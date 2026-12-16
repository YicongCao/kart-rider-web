import {
  DoubleSide,
  FrontSide,
  InstancedBufferGeometry,
  LessDepth,
  Mesh,
  MeshBasicMaterial,
  type Material,
  NotEqualStencilFunc,
  type Object3D,
  ReplaceStencilOp,
  SkinnedMesh,
  Vector2,
} from "three";

export const MODEL_OUTLINE_WIDTH_CSS_PX = 1.5;

const viewportResolution = new Vector2(1, 1);

export function setModelOutlineViewport(width: number, height: number) {
  if (!(width > 0) || !(height > 0)) return;
  viewportResolution.set(width, height);
}

export function modelOutlinesEnabled(): boolean {
  if (typeof location === "undefined") return true;
  const value = new URLSearchParams(location.search).get("gf3044ModelOutline");
  return value !== "0" && value !== "false";
}

class ModelOutlineMaterial extends MeshBasicMaterial {
  constructor(private readonly kart = false) {
    super({
      color: 0x000000,
      side: kart ? DoubleSide : FrontSide,
      forceSinglePass: true,
      stencilWrite: kart,
      stencilRef: 1,
      stencilFunc: NotEqualStencilFunc,
      depthFunc: LessDepth,
      depthWrite: false,
      toneMapped: false,
      polygonOffset: false,
    });
    this.name = "model-outline";
    this.userData = { role: "model-outline" };
  }

  override onBeforeCompile(shader: {
    uniforms: Record<string, { value: unknown }>;
    vertexShader: string;
  }) {
    shader.uniforms.uOutlineWidth = { value: MODEL_OUTLINE_WIDTH_CSS_PX };
    shader.uniforms.uOutlineResolution = { value: viewportResolution };
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        "#include <common>\nuniform float uOutlineWidth;\nuniform vec2 uOutlineResolution;",
      )
      .replace(
        "#include <project_vertex>",
        this.kart ? `#include <project_vertex>
const vec2 offsets[4] = vec2[4](vec2(1, 0), vec2(-1, 0), vec2(0, 1), vec2(0, -1));
gl_Position.xy += offsets[gl_InstanceID] * ( uOutlineWidth * 2.0 / uOutlineResolution ) * gl_Position.w;`
        : `#ifndef USE_SKINNING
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
    return this.kart ? "kart-silhouette" : "gf3044-model-outline-v2";
  }
}

function isOpaqueModelMaterial(material: Material | undefined): boolean {
  if (!material) return false;
  if (material.userData?.role !== undefined) return false;
  return !material.transparent && material.opacity >= 0.999 && material.depthWrite &&
    !material.alphaTest && !material.alphaHash && !("alphaMap" in material && material.alphaMap);
}

function canOutline(mesh: Mesh): boolean {
  if (mesh.userData.outline === true || mesh.userData.role !== undefined) return false;
  if (/plate|shadow|flame|exhaust/i.test(mesh.name)) return false;
  return !!mesh.geometry.getAttribute("position");
}

const wheelName = /^(?:extwheel|wheel|tire|tyre)(?:\d+|[_-].*)?$/i;

function kartOutlineGeometry(mesh: Mesh, wheelNames: readonly string[]) {
  const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  for (const material of materials) {
    if (!isOpaqueModelMaterial(material)) continue;
    material.stencilWrite = true;
    material.stencilRef = 1;
    material.stencilZPass = ReplaceStencilOp;
  }
  for (let node: Object3D | null = mesh; node; node = node.parent) {
    if (wheelNames.includes(node.name) || wheelName.test(node.name)) return;
  }
  const source = mesh.geometry;
  const eligible = materials.map(material => isOpaqueModelMaterial(material) && !wheelName.test(material.name));
  if (!eligible.some(Boolean)) return;
  const geometry = new InstancedBufferGeometry();
  geometry.instanceCount = 4;
  geometry.attributes = source.attributes;
  geometry.morphAttributes = source.morphAttributes;
  geometry.morphTargetsRelative = source.morphTargetsRelative;
  const { start, count } = source.drawRange;
  if (Array.isArray(mesh.material)) {
    const indices: number[] = [];
    for (const group of source.groups) {
      if (!eligible[group.materialIndex ?? 0]) continue;
      const end = Math.min(group.start + group.count, start + count);
      for (let index = Math.max(start, group.start); index < end; index++) {
        indices.push(source.index?.getX(index) ?? index);
      }
    }
    if (!indices.length) return;
    geometry.setIndex(indices);
  } else {
    geometry.setIndex(source.index);
    geometry.setDrawRange(start, count);
  }
  return geometry;
}

export function addModelOutlines(root: Object3D, kartWheelNames?: readonly string[]): Mesh[] {
  if (!modelOutlinesEnabled()) return [];

  const targets: Mesh[] = [];
  root.traverse((object) => {
    if (object instanceof Mesh && canOutline(object)) targets.push(object);
  });

  const outlines: Mesh[] = [];
  const material = new ModelOutlineMaterial(!!kartWheelNames);
  for (const mesh of targets) {
    const geometry = kartWheelNames ? kartOutlineGeometry(mesh, kartWheelNames) : mesh.geometry;
    if (!geometry) continue;
    if (!kartWheelNames && (!geometry.getAttribute("normal") ||
      ![mesh.material].flat().every(isOpaqueModelMaterial))) continue;
    let outline: Mesh;
    if (mesh instanceof SkinnedMesh) {
      const skinned = new SkinnedMesh(geometry, material);
      skinned.bindMode = mesh.bindMode;
      skinned.bindMatrix.copy(mesh.bindMatrix);
      skinned.bindMatrixInverse.copy(mesh.bindMatrixInverse);
      skinned.skeleton = mesh.skeleton;
      skinned.morphTargetDictionary = mesh.morphTargetDictionary;
      skinned.morphTargetInfluences = mesh.morphTargetInfluences;
      outline = skinned;
    } else {
      outline = new Mesh(geometry, material);
    }
    outline.name = `${mesh.name || "mesh"}-outline`;
    outline.userData = { role: "model-outline", outline: true };
    outline.renderOrder = 10;
    outline.raycast = () => {};
    mesh.add(outline);
    outlines.push(outline);
  }
  return outlines;
}
