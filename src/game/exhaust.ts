import {
  AdditiveBlending,
  type AnimationAction,
  AnimationClip,
  AnimationMixer,
  type BufferGeometry,
  type Group,
  type Material,
  Mesh,
  type MeshBasicMaterial,
  NumberKeyframeTrack,
  type Object3D,
  type Scene,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
  type Texture,
  Vector3,
} from "three";
import type { GLTF } from "three/addons/loaders/GLTFLoader.js";
import type { VehicleState } from "./vehicle";

type Atlas = {
  texture: Texture;
  frames: Array<[number, number, number]>;
  period: number;
};

interface ExhaustPuff {
  sprite: Sprite;
  direction: Vector3;
  inherited: Vector3;
  age: number;
}

interface PortEmitter {
  port: Object3D;
  booster: BoosterEffect;
  puffs: ExhaustPuff[];
  lastPort: Vector3;
  portPosition: Vector3;
  hasLastPort: boolean;
  nextEmission: number;
  puffIndex: number;
}

const SMOKE_ALPHA = 125 / 255;
const SMOKE_LIFETIME = 0.24;

function cloneEffectRoot(source: Group): Group {
  const cloned = source.clone(true);
  cloned.traverse((node) => {
    if (!(node instanceof Mesh)) return;
    if (Array.isArray(node.material)) {
      node.material = node.material.map((material) => material.clone());
    } else if (node.material) {
      node.material = node.material.clone();
    }
  });
  return cloned;
}

function collectDisposableResources(
  root: Object3D,
  geometries: Set<BufferGeometry>,
  materials: Set<Material>,
  textures: Set<Texture>,
) {
  root.traverse((node) => {
    if (!(node instanceof Mesh)) return;
    if (node.geometry) geometries.add(node.geometry);
    const list = Array.isArray(node.material) ? node.material : [node.material];
    for (const material of list) {
      if (!material) continue;
      materials.add(material);
      const map = (material as MeshBasicMaterial).map;
      if (map) textures.add(map);
    }
  });
}

function isPortVisible(port: Object3D, stopAt?: Object3D): boolean {
  let current: Object3D | null = port;
  while (current) {
    if (!current.visible) return false;
    if (current === stopAt) break;
    current = current.parent;
  }
  return true;
}

class BoosterEffect {
  readonly root: Group;
  private readonly mixer: AnimationMixer;
  private readonly action: AnimationAction;
  private readonly atlases: Atlas[] = [];

  constructor(port: Object3D, root: Group, sourceClip: AnimationClip | undefined) {
    this.root = root;
    this.root.visible = false;
    port.add(this.root);
    const clip = sourceClip ? sourceClip.clone() : new AnimationClip("effect", 0, []);
    const materials = new Set<MeshBasicMaterial>();
    this.root.traverse((node) => {
      if (!(node instanceof Mesh)) return;
      node.renderOrder = 5;
      const material: MeshBasicMaterial = node.material;
      if (!material || materials.has(material)) return;
      materials.add(material);
      material.depthWrite = false;
      material.toneMapped = false;
      if (material.userData.additive) material.blending = AdditiveBlending;
      const { uvScale, uvFrames, uvPeriodMs, opacityFrames } = material.userData;
      if (uvFrames && material.map) {
        material.map.repeat.fromArray(uvScale);
        this.atlases.push({ texture: material.map, frames: uvFrames, period: uvPeriodMs });
      }
      if (opacityFrames) {
        const keys: Array<[number, number]> = opacityFrames;
        clip.tracks.push(
          new NumberKeyframeTrack(
            node.uuid + ".material.opacity",
            keys.map(([ms]) => ms / 1000),
            keys.map(([, value]) => value),
          ),
        );
      }
    });
    this.mixer = new AnimationMixer(this.root);
    this.action = this.mixer.clipAction(clip);
    this.action.play();
  }

  sample(time: number, restart: boolean) {
    if (restart) this.action.reset().play();
    this.mixer.setTime(time);
    for (const atlas of this.atlases) {
      const ms = (time * 1000) % atlas.period;
      let index = 0;
      while (index + 1 < atlas.frames.length && atlas.frames[index + 1][0] <= ms) index++;
      const [, x, y] = atlas.frames[index];
      atlas.texture.offset.set(x, y);
    }
  }

  dispose() {
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.root);
    this.root.removeFromParent();
  }
}

export class KartExhaust {
  private readonly emitters: PortEmitter[] = [];
  private readonly wave: BoosterEffect | null;
  private ignition = -1;

  constructor(
    ports: Object3D[],
    body: Object3D,
    booster: GLTF,
    wave: GLTF,
    private readonly smoke: Texture,
    scene: Scene,
    private readonly visibilityRoot?: Object3D,
  ) {
    const validPorts = ports.filter((port): port is Object3D => Boolean(port));
    if (validPorts.length === 0) {
      this.wave = null;
      return;
    }

    this.wave = new BoosterEffect(body, wave.scene, wave.animations[0]);
    smoke.colorSpace = SRGBColorSpace;
    const puffsPerPort = validPorts.length <= 2 ? 10 : Math.max(4, Math.floor(24 / validPorts.length));

    validPorts.forEach((port, index) => {
      const effectRoot = index === 0 ? booster.scene : cloneEffectRoot(booster.scene);
      const boosterEffect = new BoosterEffect(port, effectRoot, booster.animations[0]);
      const puffs: ExhaustPuff[] = [];
      for (let i = 0; i < puffsPerPort; i += 1) {
        const sprite = new Sprite(
          new SpriteMaterial({
            map: smoke,
            color: 0xbac0c7,
            transparent: true,
            depthWrite: false,
            toneMapped: false,
          }),
        );
        sprite.visible = false;
        sprite.renderOrder = 4;
        scene.add(sprite);
        puffs.push({
          sprite,
          age: 0,
          direction: new Vector3(),
          inherited: new Vector3(),
        });
      }
      this.emitters.push({
        port,
        booster: boosterEffect,
        puffs,
        lastPort: new Vector3(),
        portPosition: new Vector3(),
        hasLastPort: false,
        nextEmission: 0,
        puffIndex: 0,
      });
    });
  }

  get portCount(): number {
    return this.emitters.length;
  }

  update(state: VehicleState, dt: number) {
    if (this.emitters.length === 0) return;

    const lit = state.boostKind !== "none";
    for (const emitter of this.emitters) {
      emitter.booster.root.visible = lit;
    }
    if (this.wave) {
      this.wave.root.visible = lit;
    }
    if (lit) {
      const restart = state.boostCount !== this.ignition;
      this.ignition = state.boostCount;
      for (const emitter of this.emitters) {
        emitter.booster.sample(state.boostElapsed, restart);
      }
      this.wave?.sample(state.boostElapsed, restart);
      if (restart) this.resetSmoke();
      return;
    }

    const kmh = Math.hypot(state.speed, state.lateralSpeed) * 3.6;
    const interval = Math.max(0.01, 0.12 - kmh * 0.0003);
    const cos = Math.cos(state.yaw);
    const sin = Math.sin(state.yaw);

    for (const emitter of this.emitters) {
      for (const puff of emitter.puffs) {
        if (puff.sprite.visible) this.advancePuff(puff, dt);
      }
      if (!isPortVisible(emitter.port, this.visibilityRoot)) {
        emitter.hasLastPort = false;
        continue;
      }

      emitter.port.updateWorldMatrix(true, false);
      emitter.portPosition.setFromMatrixPosition(emitter.port.matrixWorld);
      if (!emitter.hasLastPort) emitter.lastPort.copy(emitter.portPosition);

      // Space emissions over the travelled segment when rendering below the emission rate.
      emitter.nextEmission -= dt;
      while (emitter.nextEmission <= 0) {
        const age = -emitter.nextEmission;
        emitter.nextEmission += interval;
        if (age >= SMOKE_LIFETIME) continue;
        const puff = emitter.puffs[emitter.puffIndex];
        emitter.puffIndex = (emitter.puffIndex + 1) % emitter.puffs.length;
        puff.age = 0;
        puff.sprite.visible = true;
        puff.direction
          .set(Math.random() * 0.2 - 0.1, -1, Math.random() * 0.2 - 0.1)
          .transformDirection(emitter.port.matrixWorld);
        puff.sprite.position
          .copy(emitter.portPosition)
          .lerp(emitter.lastPort, dt > 0 ? age / dt : 0)
          .addScaledVector(puff.direction, Math.random() * 0.1);
        puff.inherited.set(
          sin * state.speed + cos * state.lateralSpeed,
          0,
          cos * state.speed - sin * state.lateralSpeed,
        );
        this.advancePuff(puff, age);
      }
      emitter.lastPort.copy(emitter.portPosition);
      emitter.hasLastPort = true;
    }
  }

  private advancePuff(puff: ExhaustPuff, dt: number) {
    puff.age += dt;
    puff.sprite.visible = puff.age < SMOKE_LIFETIME;
    if (!puff.sprite.visible) return;
    puff.sprite.position
      .addScaledVector(puff.direction, (5 - puff.age * 0.01) * dt)
      .addScaledVector(puff.inherited, dt);
    puff.inherited.multiplyScalar(Math.pow(0.9, dt));
    puff.sprite.scale.setScalar(0.22 + 0.65 * puff.age);
    puff.sprite.material.opacity = SMOKE_ALPHA * (1 - puff.age / SMOKE_LIFETIME);
  }

  reset() {
    for (const emitter of this.emitters) {
      emitter.booster.root.visible = false;
    }
    if (this.wave) {
      this.wave.root.visible = false;
    }
    this.ignition = -1;
    this.resetSmoke();
  }

  private resetSmoke() {
    for (const emitter of this.emitters) {
      emitter.hasLastPort = false;
      emitter.nextEmission = 0;
      for (const puff of emitter.puffs) puff.sprite.visible = false;
    }
  }

  dispose() {
    const geometries = new Set<BufferGeometry>();
    const materials = new Set<Material>();
    const textures = new Set<Texture>();

    for (const emitter of this.emitters) {
      collectDisposableResources(emitter.booster.root, geometries, materials, textures);
      emitter.booster.dispose();
      for (const { sprite } of emitter.puffs) {
        sprite.removeFromParent();
        sprite.material.dispose();
      }
    }
    if (this.wave) {
      collectDisposableResources(this.wave.root, geometries, materials, textures);
      this.wave.dispose();
    }
    for (const geometry of geometries) geometry.dispose();
    for (const texture of textures) texture.dispose();
    for (const material of materials) material.dispose();
    this.smoke.dispose();
  }
}
