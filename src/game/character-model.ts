import {
  type AnimationClip,
  type Group,
  LoadingManager,
  Mesh,
  PropertyBinding,
} from "three";
import type { CharacterCatalogEntry, CharacterMeta } from "../types";
import { isSelectableCharacter, LEGACY_DAO_ENTRY } from "./character-catalog";
import { loadModel } from "./load-model";
import { disposeObjectTree } from "./model-resources";

export const RIDER_CLIPS = {
  forward: "f40",
  steerLeft: "f41",
  steerRight: "f42",
  lookBackLeft: "f45",
  lookBackRight: "f46",
} as const;

export interface CharacterModel {
  scene: Group;
  clips: AnimationClip[];
}

async function loadRootName(url: string | null): Promise<string | undefined> {
  if (!url) return undefined;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} (HTTP ${response.status})`);
  const meta: CharacterMeta = await response.json().catch((error: unknown) => {
    throw new Error(`人物元数据解析失败 (${url})`, { cause: error });
  });
  if (!meta || typeof meta !== "object" || Array.isArray(meta)) {
    throw new Error(`人物元数据格式无效 (${url})`);
  }
  if (meta.rig !== undefined &&
    (!meta.rig || typeof meta.rig !== "object" || Array.isArray(meta.rig))) {
    throw new Error(`人物元数据的 rig 无效 (${url})`);
  }
  const root = meta.rig?.root;
  if (root !== undefined && (typeof root !== "string" || !root.trim())) {
    throw new Error(`人物元数据的 rig.root 无效 (${url})`);
  }
  return root;
}

export async function loadCharacterModel(
  character: CharacterCatalogEntry,
  progressManager?: LoadingManager,
): Promise<CharacterModel> {
  if (!isSelectableCharacter(character)) {
    throw new Error(`人物 ${character.id} 不可用`);
  }
  const { id, modelUrl, metaUrl, animationsUrl } = character;
  const manager = new LoadingManager();
  // GLTFLoader may resolve a model after failing to decode one of its textures.
  let failedResource: string | undefined;
  manager.onError = (url) => {
    failedResource ??= url.startsWith("data:") ? "内嵌资源" : url;
  };
  progressManager?.itemStart(modelUrl);
  try {
    const { GLTFLoader } = await import("three/addons/loaders/GLTFLoader.js");
    const loader = new GLTFLoader(manager);
    const [model, bundle, root] = await Promise.allSettled([
      loadModel(loader, modelUrl),
      animationsUrl && animationsUrl !== modelUrl ? loader.loadAsync(animationsUrl) : null,
      loadRootName(metaUrl),
    ] as const);
    try {
      if (model.status === "rejected") throw model.reason;
      if (bundle.status === "rejected") throw bundle.reason;
      if (root.status === "rejected") throw root.reason;
      if (failedResource) throw new Error(`资源无法解码 (${failedResource})`);

      const { scene } = model.value;
      const rootName = root.value ??
        (modelUrl === LEGACY_DAO_ENTRY.modelUrl ? "char_root" : undefined);
      const rig = rootName ? scene.getObjectByName(rootName) : scene;
      if (!rig) throw new Error(`缺少骨架根节点 ${rootName}`);
      let hasMesh = false;
      scene.traverse((object) => {
        if (object instanceof Mesh && object.geometry.getAttribute("position")?.count > 0) {
          hasMesh = true;
        }
      });
      if (!hasMesh) throw new Error("模型没有可渲染网格");

      const shared = bundle.value?.animations ?? [];
      if (bundle.value && shared.length === 0) {
        throw new Error(`共用动作文件没有动画 (${animationsUrl})`);
      }
      const clips = new Map([...shared, ...model.value.animations].map((clip) => [clip.name, clip]));
      if (!clips.has(RIDER_CLIPS.forward)) {
        throw new Error(`缺少驾姿动作 ${RIDER_CLIPS.forward}`);
      }
      const drivingClips: AnimationClip[] = [];
      for (const name of Object.values(RIDER_CLIPS)) {
        const clip = clips.get(name);
        if (!clip) continue;
        if (clip.tracks.length === 0 || !clip.validate()) {
          throw new Error(`动作 ${name} 的关键帧无效`);
        }
        for (const track of clip.tracks) {
          const binding = PropertyBinding.parseTrackName(track.name);
          if (!PropertyBinding.findNode(scene, binding.nodeName)) {
            throw new Error(`动作 ${name} 缺少目标节点 ${binding.nodeName}`);
          }
        }
        drivingClips.push(clip);
      }

      // Use the rig's parent space at the vehicle mount and keep the complete skin hierarchy.
      if (rig.parent) {
        scene.updateMatrixWorld(true);
        const parent = rig.parent.matrixWorld;
        const determinant = parent.determinant();
        if (!Number.isFinite(determinant) || determinant === 0) {
          throw new Error(`骨架根节点 ${rootName} 的父变换不可逆`);
        }
        scene.matrix.premultiply(parent.clone().invert());
        scene.matrixAutoUpdate = false;
        scene.matrixWorldNeedsUpdate = true;
      }
      return { scene, clips: drivingClips };
    } catch (error) {
      if (model.status === "fulfilled") disposeObjectTree(model.value.scene);
      throw error;
    } finally {
      if (bundle.status === "fulfilled" && bundle.value) disposeObjectTree(bundle.value.scene);
    }
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`人物 ${id} 加载失败 (${modelUrl}): ${detail}`, { cause: error });
  } finally {
    progressManager?.itemEnd(modelUrl);
  }
}
