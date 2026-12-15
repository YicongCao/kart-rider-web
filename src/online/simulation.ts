import { RaceCar } from "./simulation/car";
import { decodeScene } from "./simulation/scene";

export { decodeScene };
export * from "./simulation/contracts";
export * from "./simulation/pack";
export { createWorld, createPredictor } from "./simulation/world";

export class DuelSimulation extends RaceCar {
  constructor(module: WebAssembly.Module, scene: ReturnType<typeof decodeScene>, seat: number) {
    if (seat !== 0 && seat !== 1) throw new RangeError("Invalid duel seat");
    super(module, scene, seat);
  }
}
export * from "./simulation/replay";
