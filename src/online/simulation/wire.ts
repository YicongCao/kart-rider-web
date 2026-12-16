import { checkpointSize, CP3_BYTES, validMask, type FollowFrame, type RemoteBody, type SeatSnapshot } from "./contracts";

export const WIRE_VERSION = 4;
const HEADER = 80;
const REMOTE = 48;
const FOLLOW = 64;
const cameraKeys = ["x", "y", "z", "targetX", "targetY", "targetZ", "upX", "upY", "upZ", "fov"] as const;
const flags = ["finished", "dnf", "protected", "grounded", "drifting", "driftPose", "wrongWay", "throttle"] as const;
const angle = 32767 / Math.PI;

function check(ok: boolean) {
  if (!ok) throw Error("Invalid multiplayer snapshot");
}

function quantize(x: number, scale: number, low = -32767, high = 32767) {
  check(Number.isFinite(x));
  return Math.max(low, Math.min(high, Math.round(x * scale)));
}

function writeRemote(v: DataView, p: number, r: RemoteBody) {
  v.setUint8(p, r.seat);
  v.setUint8(p + 1, flags.reduce((bits, name, i) => bits | (Number(r[name]) << i), 0));
  v.setUint8(p + 2, r.rank ?? 0);
  v.setUint8(p + 3, r.lap | (r.disconnected ? 128 : 0));
  v.setFloat32(p + 4, r.x, true);
  v.setFloat32(p + 8, r.y, true);
  v.setFloat32(p + 12, r.z, true);
  [r.vx, r.verticalSpeed, r.vz, r.yaw, r.pitch, r.roll].forEach((value, i) =>
    v.setInt16(p + 16 + 2 * i, quantize(value, i < 3 ? 64 : angle), true));
  v.setInt8(p + 28, quantize(r.steer, 127, -127, 127));
  v.setUint8(p + 29, r.boostKind | (r.driftPhase << 4));
  v.setUint16(p + 30, r.routeIndex, true);
  v.setUint8(p + 32, quantize(r.gauge01, 255, 0, 255));
  v.setUint8(p + 33, r.n2o);
  v.setUint16(p + 34, quantize(r.boostElapsed, 1000, 0, 65535), true);
  v.setUint16(p + 36, quantize(r.boostRemaining, 1000, 0, 65535), true);
  v.setInt16(p + 38, quantize(r.yawRate, 1024), true);
  v.setUint16(p + 40, r.resetSeq, true);
  v.setUint16(p + 42, r.contactSeq, true);
  v.setUint32(p + 44, r.terminalStep, true);
}

function readRemote(v: DataView, p: number): RemoteBody {
  const bits = v.getUint8(p + 1);
  const u = (i: number) => v.getUint16(p + i, true);
  const s = (i: number) => v.getInt16(p + i, true);
  const x = v.getFloat32(p + 4, true), y = v.getFloat32(p + 8, true), z = v.getFloat32(p + 12, true);
  const lap = v.getUint8(p + 3) & 127;
  check([x, y, z].every(Number.isFinite) && lap <= 3 && v.getUint8(p + 2) <= 8 && (bits & 3) !== 3);
  return {
    seat: v.getUint8(p), rank: v.getUint8(p + 2) || null, lap, disconnected: !!(v.getUint8(p + 3) & 128),
    finished: !!(bits & 1), dnf: !!(bits & 2), protected: !!(bits & 4), grounded: !!(bits & 8),
    drifting: !!(bits & 16), driftPose: !!(bits & 32), wrongWay: !!(bits & 64), throttle: !!(bits & 128),
    x, y, z, vx: s(16) / 64, verticalSpeed: s(18) / 64, vz: s(20) / 64,
    yaw: s(22) / angle, pitch: s(24) / angle, roll: s(26) / angle,
    steer: v.getInt8(p + 28) / 127, boostKind: v.getUint8(p + 29) & 15, driftPhase: v.getUint8(p + 29) >> 4,
    routeIndex: u(30), gauge01: v.getUint8(p + 32) / 255, n2o: v.getUint8(p + 33),
    boostElapsed: u(34) / 1000, boostRemaining: u(36) / 1000, yawRate: s(38) / 1024,
    resetSeq: u(40), contactSeq: u(42), terminalStep: v.getUint32(p + 44, true),
  };
}

function seatsOf(local: number, bitmap: number) {
  check(local < 8 && !!(bitmap & (1 << local)));
  const seats: number[] = [];
  for (let i = 0; i < 8; i++) if (i !== local && (bitmap & (1 << i))) seats.push(i);
  check(seats.length > 0);
  return seats;
}

export function packSeatSnapshot(s: SeatSnapshot): Uint8Array {
  const d = s.local;
  const id = s.raceId.replaceAll("-", "");
  const seats = s.remotes.reduce((bits, r) => bits | (1 << r.seat), 1 << d.seat);
  const order = seatsOf(d.seat, seats);
  const version = s.checkpoint[1];
  const size = checkpointSize(version);
  check(/^[a-f0-9]{32}$/i.test(id) && order.length === s.remotes.length &&
    s.checkpoint.length === size && s.checkpoint[0] === 0x44 && s.checkpoint[2] === d.seat &&
    d.lapSteps.length <= 3 && validMask(d.mask) &&
    Number.isInteger(s.ack) && s.ack >= 0 && s.ack <= 0xffffffff);
  let used = size;
  while (used > CP3_BYTES && s.checkpoint[used - 1] === 0) used--;
  const start = version === 4 ? HEADER + 2 : HEADER;
  const bytes = new Uint8Array(start + used + REMOTE * order.length + (s.follow ? FOLLOW : 0));
  const v = new DataView(bytes.buffer);
  if (version === 4) v.setUint16(HEADER, used, true);
  bytes.set([0x53, version, d.seat, seats]);
  for (let i = 0; i < 16; i++) bytes[4 + i] = parseInt(id.slice(i * 2, i * 2 + 2), 16);
  v.setUint32(20, s.step, true);
  v.setUint32(24, s.deadline, true);
  v.setFloat64(28, s.now, true);
  v.setUint32(36, s.ack, true);
  bytes[40] = d.mask;
  bytes[41] = d.rank ?? 0;
  bytes[42] = d.lapSteps.length;
  bytes[43] = Number(d.protected) | Number(d.disconnected) << 1 | Number(d.crossedStart) << 2;
  d.lapSteps.forEach((step, i) => v.setUint32(44 + 4 * i, step, true));
  v.setUint32(56, s.lastInputStep, true);
  bytes[60] = s.follow?.seat ?? 255;
  bytes[61] = d.contacts;
  v.setUint16(62, d.resetSeq, true);
  v.setUint32(64, d.protectedUntil, true);
  v.setUint32(68, d.contactSeq, true);
  v.setUint32(72, d.finishStep ?? 0, true);
  v.setUint32(76, d.dnfStep ?? 0, true);
  bytes.set(s.checkpoint.subarray(0, used), start);
  let p = start + used;
  for (const seat of order) {
    const remote = s.remotes.find(r => r.seat === seat);
    if (!remote) throw Error("Missing remote seat");
    writeRemote(v, p, remote);
    p += REMOTE;
  }
  const f = s.follow;
  if (f) {
    check(order.includes(f.seat) && f.lapSteps.length <= 3);
    cameraKeys.forEach((key, i) => v.setFloat32(p + i * 4, f.camera[key], true));
    f.lapSteps.forEach((step, i) => v.setUint32(p + 40 + i * 4, step, true));
    v.setUint32(p + 52, f.collisionCount, true);
    v.setUint32(p + 56, f.nitroCount, true);
    v.setFloat32(p + 60, f.worldSpeed, true);
  }
  return bytes;
}

export function unpackSeatSnapshot(input: ArrayBuffer | Uint8Array): SeatSnapshot {
  const b = new Uint8Array(input);
  const v = new DataView(b.buffer);
  const u = (i: number) => v.getUint32(i, true);
  const seat = b[2];
  const order = seatsOf(seat, b[3]);
  const hasFollow = b[60] !== 255;
  const size = checkpointSize(b[1]);
  const start = b[1] === 4 ? HEADER + 2 : HEADER;
  check(b[0] === 0x53 && b.length >= start);
  const used = b[1] === 4 ? v.getUint16(HEADER, true) : size;
  check(used >= CP3_BYTES && used <= size && (used === CP3_BYTES || b[start + used - 1] !== 0) &&
    b.length === start + used + REMOTE * order.length + (hasFollow ? FOLLOW : 0));
  const hex = Array.from(b.subarray(4, 20), n => n.toString(16).padStart(2, "0")).join("");
  const raceId = hex.replace(/^(........)(....)(....)(....)(............)$/, "$1-$2-$3-$4-$5");
  const step = u(20), deadline = u(24), now = v.getFloat64(28, true);
  const finishStep = u(72) || null, dnfStep = u(76) || null;
  check(Number.isFinite(now) && step <= deadline && deadline <= 300000 && validMask(b[40]) &&
    b[41] <= 8 && b[42] <= 3 && !(finishStep && dnfStep) && u(56) <= step);
  const local = {
    seat, mask: b[40], rank: b[41] || null, lapSteps: [u(44), u(48), u(52)].slice(0, b[42]),
    protected: !!(b[43] & 1), disconnected: !!(b[43] & 2), crossedStart: !!(b[43] & 4),
    contacts: b[61], resetSeq: v.getUint16(62, true), protectedUntil: u(64), contactSeq: u(68),
    finishStep, dnfStep,
  };
  const checkpoint = new Uint8Array(size);
  checkpoint.set(b.subarray(start, start + used));
  check(checkpoint[0] === 0x44 && checkpoint[1] === b[1] && checkpoint[2] === seat &&
    checkpoint[3] <= 1 && u(start + 4) === u(start + 16) && u(start + 4) <= step);
  let p = start + used;
  const remotes = order.map(index => {
    const remote = readRemote(v, p);
    check(remote.seat === index);
    p += REMOTE;
    return remote;
  });
  let follow: FollowFrame | undefined;
  if (hasFollow) {
    const target = remotes.find(r => r.seat === b[60]);
    if (!target || target.finished || target.dnf || target.disconnected) throw Error("Invalid follow seat");
    const camera = {} as FollowFrame["camera"];
    cameraKeys.forEach((key, i) => camera[key] = v.getFloat32(p + 4 * i, true));
    const worldSpeed = v.getFloat32(p + 60, true);
    check([...Object.values(camera), worldSpeed].every(Number.isFinite));
    follow = { seat: target.seat, camera, lapSteps: [u(p + 40), u(p + 44), u(p + 48)].slice(0, target.lap),
      collisionCount: u(p + 52), nitroCount: u(p + 56), worldSpeed };
  }
  return { raceId, step, deadline, now, ack: u(36), lastInputStep: u(56), local, checkpoint, remotes, follow };
}

export { packSeatSnapshot as packSnapshotV3, unpackSeatSnapshot as unpackSnapshotV3 };
