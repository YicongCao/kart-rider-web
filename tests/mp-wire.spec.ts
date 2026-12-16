import { expect, test } from "playwright/test";
import { packSeatSnapshot, unpackSeatSnapshot, type SeatSnapshot } from "../src/online/protocol";
import { CP3_BYTES, CP4_BYTES } from "../src/online/simulation/contracts";

for (const [version, size] of [[3, CP3_BYTES], [4, CP4_BYTES]]) {
  test(`wire${version} sparse seat roundtrip and packet framing`, () => {
    const checkpoint = new Uint8Array(size);
    checkpoint.set([0x44, version, 6, 0, 25]);
    checkpoint[16] = 25;
    if (version === 4) checkpoint[900] = 12;
    const snapshot: SeatSnapshot = {
      raceId: "11223344-5566-7788-99aa-bbccddeeff00", step: 25, deadline: 300000, now: 52.25,
      ack: 3, lastInputStep: 24, checkpoint,
      local: { seat: 6, rank: 1, lapSteps: [], mask: 1, finishStep: null, dnfStep: null,
        protected: true, protectedUntil: 521, disconnected: false, crossedStart: true,
        contacts: 0, contactSeq: 1, resetSeq: 1 },
      remotes: [{ seat: 2, rank: 2, lap: 0, finished: false, dnf: false, disconnected: false,
        protected: false, grounded: true, drifting: false, driftPose: false, wrongWay: false,
        throttle: true, terminalStep: 0, x: 1, y: 2, z: 3, vx: 20, vz: -15, verticalSpeed: 1,
        yaw: 0, pitch: 0, roll: 0, steer: 1, yawRate: 2, routeIndex: 12, gauge01: 1,
        n2o: 1, boostKind: 1, driftPhase: 0, boostElapsed: 0.1, boostRemaining: 0.2,
        resetSeq: 1, contactSeq: 1 }],
    };
    const bytes = packSeatSnapshot(snapshot);
    expect(bytes.length).toBe(version === 3 ? 680 : 82 + 901 + 48);
    expect(unpackSeatSnapshot(bytes)).toEqual(snapshot);
    expect(packSeatSnapshot(unpackSeatSnapshot(bytes))).toEqual(bytes);
    const remotes = [0, 1, 2, 3, 4, 5, 7].map(seat => ({ ...snapshot.remotes[0], seat }));
    const full = packSeatSnapshot({ ...snapshot, remotes });
    expect(full.byteLength).toBe(version === 3 ? 968 : 82 + 901 + 48 * 7);
    expect(unpackSeatSnapshot(full).checkpoint).toEqual(checkpoint);
    expect(() => unpackSeatSnapshot(bytes.subarray(0, -1))).toThrow();
    if (version === 4) {
      const invalid = full.slice();
      new DataView(invalid.buffer).setUint16(80, CP4_BYTES + 1, true);
      expect(() => unpackSeatSnapshot(invalid)).toThrow();
      checkpoint[size - 1] = 1;
      expect(unpackSeatSnapshot(packSeatSnapshot(snapshot))).toEqual(snapshot);
    }
    full[version === 3 ? 81 : 83] = version === 3 ? 4 : 3;
    expect(() => unpackSeatSnapshot(full)).toThrow();
    bytes[1] = 2;
    expect(() => unpackSeatSnapshot(bytes)).toThrow();
  });
}
