import { raceVehicleOffsets as offsets, type Gf3044OnlineExports } from "../../game/gf3044-race-core";
import { KartSimVehicle } from "../../game/kartsim-vehicle";
import { STEP_MS } from "../protocol";
import type { Entry, SimulationOptions } from "./contracts";
import { onlineKartSimTrack } from "./kartsim-track";

const phase = { none: 0, trigger: 1, active: 2, decay: 3 };
const boost = { none: 0, start: 1, drift: 2, nitro: 3 };

export function createOnlineVehicle({ spec, scene, configs }: SimulationOptions, entry: Entry) {
  const config = configs.get(entry.kartId);
  if (!config || config.kart.id !== entry.kartId) throw Error("Invalid KartSim vehicle");
  const [startX, startY, startZ, yaw] = scene.starts[entry.grid];
  return new KartSimVehicle(onlineKartSimTrack(scene), config.kart, config.meta, spec.channel,
    { x: startX, y: startY, z: startZ }, yaw);
}

export class KartSimMotion {
  private readonly view: DataView;

  constructor(private readonly vehicle: KartSimVehicle, private readonly core: Gf3044OnlineExports,
    private readonly body: Float32Array, private readonly bounds: { width: number; length: number; mass: number }) {
    this.view = new DataView(core.memory.buffer, core.gf3044RaceStateOffset(), core.gf3044RaceStateSize());
    this.publish(0);
  }

  begin(step: number, mask: number) {
    const { vehicle, body } = this;
    const { state } = vehicle.physics;
    body[0] = state.x;
    body[1] = state.y;
    body[2] = state.z;
    body[3] = state.heading;
    const throttle = mask & 1;
    if (throttle && step * STEP_MS <= vehicle.tuning.startBoostWindow * 1000 &&
        !this.view.getFloat32(offsets.throttle, true)) vehicle.primeStartBoost();
    vehicle.step(STEP_MS / 1000, {
      throttle, brake: (mask >> 1) & 1, steer: ((mask >> 2) & 1) - ((mask >> 3) & 1),
      drift: !!(mask & 16), boost: !!(mask & 32),
    });
    body[4] = state.x;
    body[5] = state.y;
    body[6] = state.z;
    body[7] = state.heading;
    body[8] = state.vx;
    body[9] = state.vz;
    body[10] = this.bounds.width;
    body[11] = this.bounds.length;
    body[12] = this.bounds.mass;
    body.fill(0, 13);
  }

  end(mask: number) {
    const { vehicle, body, core, view } = this;
    if (body[14]) {
      const physics = vehicle.physics;
      const { position, linearVelocity } = physics.body;
      position.x = body[4];
      position.z = body[6];
      linearVelocity.x = body[8];
      linearVelocity.z = body[9];
      physics.syncPresentationFields();
    }
    this.publish(mask);
    const resets = view.getUint32(offsets.resetCount, true);
    if (core.gf3044RaceOnlineKartSimCommit(Number(vehicle.consumeResetRequest())) !== 0) {
      throw Error("KartSim race commit failed");
    }
    if (view.getUint32(offsets.resetCount, true) !== resets) {
      vehicle.resetPose(view.getFloat32(offsets.x, true), view.getFloat32(offsets.y, true),
        view.getFloat32(offsets.z, true), view.getFloat32(offsets.yaw, true));
      this.publish(0);
    }
  }

  private publish(mask: number) {
    const { vehicle, view } = this;
    const state = vehicle.state;
    const suspension = state.suspension!;
    const { orientation, angularVelocity, velocity } = vehicle.physicsSnapshot;
    const input = vehicle.physics.state;
    view.setFloat32(offsets.x, state.x, true);
    view.setFloat32(offsets.y, state.y, true);
    view.setFloat32(offsets.z, state.z, true);
    view.setFloat32(offsets.vx, velocity.x, true);
    view.setFloat32(offsets.vy, velocity.y, true);
    view.setFloat32(offsets.vz, velocity.z, true);
    view.setFloat32(offsets.forwardSpeed, state.speed, true);
    view.setFloat32(offsets.lateralSpeed, state.lateralSpeed, true);
    view.setFloat32(offsets.planarSpeed, state.planarSpeed, true);
    view.setFloat32(offsets.worldSpeed, state.worldSpeed, true);
    view.setFloat32(offsets.yaw, state.yaw, true);
    view.setFloat32(offsets.yawRate, state.yawRate, true);
    view.setFloat32(offsets.roll, state.roll, true);
    view.setFloat32(offsets.pitch, suspension.pitch, true);
    view.setFloat32(offsets.quatX, orientation.x, true);
    view.setFloat32(offsets.quatY, orientation.y, true);
    view.setFloat32(offsets.quatZ, orientation.z, true);
    view.setFloat32(offsets.quatW, orientation.w, true);
    view.setFloat32(offsets.angvelX, angularVelocity.x, true);
    view.setFloat32(offsets.angvelY, angularVelocity.y, true);
    view.setFloat32(offsets.angvelZ, angularVelocity.z, true);
    view.setFloat32(offsets.gauge, state.gauge * vehicle.tuning.driftMaxGauge, true);
    view.setFloat32(offsets.gauge01, state.gauge, true);
    view.setUint32(offsets.n2o, state.n2oCharges, true);
    view.setUint32(offsets.grounded, Number(suspension.grounded), true);
    view.setFloat32(offsets.supportHeight, suspension.surfaceHeight ?? state.y, true);
    view.setFloat32(offsets.verticalSpeed, suspension.verticalSpeed, true);
    view.setFloat32(offsets.frontContact, suspension.frontContact, true);
    view.setFloat32(offsets.rearContact, suspension.rearContact, true);
    view.setUint32(offsets.drifting, Number(state.drifting), true);
    view.setUint32(offsets.driftPhase, phase[state.driftPhase], true);
    view.setFloat32(offsets.driftTime, input.driftTime, true);
    view.setFloat32(offsets.driftSteer, input.driftDirection, true);
    view.setFloat32(offsets.boostRemaining, state.boostRemaining, true);
    view.setUint32(offsets.boostKind, boost[state.boostKind], true);
    view.setUint32(offsets.boostCount, state.boostCount, true);
    view.setUint32(offsets.miniBoostCount, state.miniBoostCount, true);
    view.setUint32(offsets.nitroCount, state.nitroCount, true);
    view.setUint32(offsets.collisionCount, state.collisionCount, true);
    view.setFloat32(offsets.impactSpeed, state.impactSpeed, true);
    for (let wheel = 0; wheel < 4; wheel++) {
      view.setFloat32(offsets.wheelTravel + wheel * 4, suspension.travel[wheel], true);
    }
    view.setFloat32(offsets.steer, input.steering, true);
    view.setFloat32(offsets.throttle, mask & 1, true);
    view.setFloat32(offsets.brake, (mask >> 1) & 1, true);
    view.setUint32(offsets.driftPose, Number(state.drifting), true);
    view.setFloat32(offsets.boostElapsed, state.boostElapsed, true);
  }
}
