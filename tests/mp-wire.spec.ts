import { expect, test } from "playwright/test";
import { packSnapshotV3, unpackSnapshotV3, type SeatSnapshot } from "../src/online/protocol";

test("wire3 sparse seat roundtrip and packet framing", () => {
  const checkpoint = new Uint8Array(552);
  checkpoint.set([0x44, 3, 6, 0, 25]);
  checkpoint[16] = 25;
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
  const bytes = packSnapshotV3(snapshot);
  expect(bytes.length).toBe(680);
  expect(unpackSnapshotV3(bytes)).toEqual(snapshot);
  expect(packSnapshotV3(unpackSnapshotV3(bytes))).toEqual(bytes);
  const remotes = [0, 1, 2, 3, 4, 5, 7].map(seat => ({ ...snapshot.remotes[0], seat }));
  const full = packSnapshotV3({ ...snapshot, remotes });
  expect(full.byteLength).toBe(968);
  expect(unpackSnapshotV3(full).checkpoint).toEqual(checkpoint);
  expect(() => unpackSnapshotV3(bytes.subarray(0, -1))).toThrow();
  bytes[1] = 2;
  expect(() => unpackSnapshotV3(bytes)).toThrow();
});
