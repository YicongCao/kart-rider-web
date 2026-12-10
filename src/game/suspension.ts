import type { GroundHit } from "./track-collision";
import { ORIGINAL_WORLD_GRAVITY } from "./original-kinematics";

const GRAVITY = -ORIGINAL_WORLD_GRAVITY;
export const CONTACT_TOLERANCE = 0.018;
const CREST_CLEARANCE = 0.08;
const ROAD_SPEED_FILTER_TIME = 0.04;
const SLOPE_FILTER_TIME = 0.035;
const LANDING_REACH = 0.16;
// Minimum relative speed at which a crest clears ordinary wheel travel.
const MIN_CREST_LAUNCH_SPEED = 2.5;
const MAX_STEP_UP = 0.65;
const FRONT_AXLE = 0.435;
const REAR_AXLE = -0.497;
const FRONT_HALF_TRACK = 0.460;
const REAR_HALF_TRACK = 0.434;
const GAP_PROBE_DISTANCE = 18;
// Allows the measured 38 m/s ice-ravine approach to reach its opposite lip.
const MAX_GAP_APEX = 1.25;
export const WHEEL_OFFSETS = [
  [FRONT_HALF_TRACK, FRONT_AXLE],
  [-FRONT_HALF_TRACK, FRONT_AXLE],
  [REAR_HALF_TRACK, REAR_AXLE],
  [-REAR_HALF_TRACK, REAR_AXLE],
] as const;

export type GroundProbe = (
  x: number, z: number, height: number, ceiling: number, previousContactHeight?: number,
) => number | null;

type SweepLanding = (projectedY: number) => GroundHit | null;

class Spring {
  value = 0;
  velocity = 0;

  reset(value = 0) {
    this.value = value;
    this.velocity = 0;
  }

  step(target: number, frequency: number, damping: number, dt: number) {
    this.velocity += ((target - this.value) * frequency ** 2 - 2 * damping * frequency * this.velocity) * dt;
    this.value += this.velocity * dt;
  }
}

export class KartSuspension {
  grounded = true;
  frontContact = 1;
  rearContact = 1;
  verticalSpeed = 0;
  surfaceHeight: number | null = null;
  readonly pitch = new Spring();
  readonly roll = new Spring();
  readonly heave = new Spring();
  private readonly wheelHeights: Array<number | null> = [null, null, null, null];
  private launchOffset = 0;
  private rideHeight = 0;
  private groundSlope = 0;
  private groundBank = 0;
  private centerContact: { x: number; y: number; z: number } | null = null;
  private roadClimbSpeed: number | null = null;
  private pendingFlight: { separation: number; velocity: number } | null = null;

  reset(surfaceHeight: number | null = null) {
    this.grounded = true;
    this.frontContact = 1;
    this.rearContact = 1;
    this.verticalSpeed = 0;
    this.surfaceHeight = surfaceHeight;
    this.wheelHeights.fill(null);
    this.launchOffset = 0;
    this.rideHeight = 0;
    this.groundSlope = 0;
    this.groundBank = 0;
    this.centerContact = null;
    this.roadClimbSpeed = null;
    this.pendingFlight = null;
    this.pitch.reset();
    this.roll.reset();
    this.heave.reset();
  }

  groundNormal(yaw: number) {
    const sin = Math.sin(yaw);
    const cos = Math.cos(yaw);
    const length = Math.hypot(1, this.groundSlope, this.groundBank);
    return {
      x: (-this.groundBank * cos - this.groundSlope * sin) / length,
      y: 1 / length,
      z: (this.groundBank * sin - this.groundSlope * cos) / length,
    };
  }

  travel() {
    return this.wheelHeights.map((height, index) => {
      if (!this.grounded) return -0.055;
      if (height === null) return 0;
      const [right, forward] = WHEEL_OFFSETS[index];
      const wheelPlane = this.rideHeight + this.heave.value +
        Math.sin(this.pitch.value) * forward + Math.sin(this.roll.value) * right;
      return Math.max(-0.12, Math.min(0.12, height - wheelPlane));
    });
  }

  step(x: number, y: number, z: number, yaw: number, speed: number, lateral: number, probe: GroundProbe, dt: number, sweepLanding?: SweepLanding) {
    const sin = Math.sin(yaw);
    const cos = Math.cos(yaw);
    let projectedVelocity = this.verticalSpeed - GRAVITY * dt;
    const projectedY = y + projectedVelocity * dt;
    const landing = this.grounded ? null : sweepLanding?.(projectedY);
    if (landing) {
      x = landing.x;
      z = landing.z;
    }
    const ceiling = this.grounded ? y + MAX_STEP_UP : Math.max(y, projectedY) + LANDING_REACH;
    const previousCenter = this.centerContact;
    const sample = (sampleX: number, sampleZ: number, previousContactHeight?: number) => {
      // Probe each wheel at its height on the struck plane. At a steep
      // downhill landing the rear axle can be above the centre's ceiling.
      if (landing) {
        const floor = landing.y + (sampleX - x) * landing.slopeX + (sampleZ - z) * landing.slopeZ;
        const height = probe(sampleX, sampleZ, floor, floor + LANDING_REACH);
        return height !== null && Math.abs(height - floor) <= LANDING_REACH ? height : null;
      }
      const height = probe(sampleX, sampleZ, y, ceiling, this.grounded ? previousContactHeight : undefined);
      return height !== null && height <= ceiling ? height : null;
    };
    const center = sample(x, z, previousCenter?.y);
    for (const [index, [right, forward]] of WHEEL_OFFSETS.entries()) {
      this.wheelHeights[index] = sample(
        x + right * cos + forward * sin,
        z - right * sin + forward * cos,
        this.wheelHeights[index] ?? undefined,
      );
    }
    const [frontRight, frontLeft, rearRight, rearLeft] = this.wheelHeights;
    const front = frontRight !== null && frontLeft !== null ? (frontRight + frontLeft) / 2 : frontRight ?? frontLeft;
    const rear = rearRight !== null && rearLeft !== null ? (rearRight + rearLeft) / 2 : rearRight ?? rearLeft;
    const slope = front !== null && rear !== null ? (front - rear) / (FRONT_AXLE - REAR_AXLE)
      : landing ? sin * landing.slopeX + cos * landing.slopeZ : null;
    const frontBank = frontRight !== null && frontLeft !== null ? (frontRight - frontLeft) / (2 * FRONT_HALF_TRACK) : null;
    const rearBank = rearRight !== null && rearLeft !== null ? (rearRight - rearLeft) / (2 * REAR_HALF_TRACK) : null;
    const bank = frontBank !== null && rearBank !== null ? (frontBank + rearBank) / 2 : frontBank ?? rearBank ??
      (landing ? cos * landing.slopeX - sin * landing.slopeZ : null);
    const wheelPlane = front !== null && rear !== null && slope !== null ? front - slope * FRONT_AXLE : null;
    const support = landing?.y ?? (wheelPlane !== null && center !== null
      ? Math.max(center - 0.09, Math.min(center + 0.09, wheelPlane)) : wheelPlane ?? center) ??
      (front !== null ? front - this.groundSlope * FRONT_AXLE :
        rear !== null ? rear - this.groundSlope * REAR_AXLE : null);
    const previousSurface = this.surfaceHeight;
    this.surfaceHeight = center ?? support;
    const roadStep = previousCenter !== null && center !== null ? center - previousCenter.y : 0;
    // A front axle that has crossed the lip already sees the downhill slope.
    // Carry the approach velocity through the loss of support.
    const incomingClimb = this.pendingFlight?.velocity ?? this.roadClimbSpeed ?? this.verticalSpeed;
    const crestVelocity = incomingClimb - GRAVITY * dt;
    const crestSeparation = (this.pendingFlight?.separation ?? 0) + crestVelocity * dt - roadStep;
    const separationSpeed = crestVelocity - roadStep / dt;
    const overCrest = this.grounded && center !== null && previousCenter !== null &&
      front !== null && rear !== null && this.roadClimbSpeed !== null && crestSeparation > 0;
    const crestTakeoff = overCrest && crestSeparation > CREST_CLEARANCE &&
      (crestVelocity >= MIN_CREST_LAUNCH_SPEED ||
        (Math.hypot(speed, lateral) >= 20 && separationSpeed >= MIN_CREST_LAUNCH_SPEED &&
          this.hasContinuousDescent(x, center!, z, sin, cos, speed, lateral, roadStep / dt, probe)));

    // An uphill deck can meet a kart that is still climbing. A sweep accepts
    // that top-side crossing without catching the underside of an overpass.
    const closeContact = support !== null && support >= projectedY - CONTACT_TOLERANCE &&
      (this.grounded || (projectedVelocity <= 0 && support <= y + (sweepLanding ? 0 : LANDING_REACH)));
    if (support !== null && !crestTakeoff && (landing || closeContact)) {
      this.pendingFlight = overCrest
        ? { separation: crestSeparation, velocity: crestVelocity }
        : null;
      const wasGrounded = this.grounded;
      this.centerContact = center === null ? null : { x, y: center, z };
      if (wasGrounded && center !== null) {
        const planeSupported = wheelPlane !== null && slope !== null && bank !== null &&
          Math.abs(center - wheelPlane) <= CONTACT_TOLERANCE &&
          this.wheelHeights.every((height, index) => {
            const [right, forward] = WHEEL_OFFSETS[index];
            return height !== null &&
              Math.abs(height - (wheelPlane + slope * forward + bank * right)) <= CONTACT_TOLERANCE;
          });
        const supportClimbSpeed = planeSupported
          ? slope * speed + bank * lateral
          : this.groundSlope * speed + this.groundBank * lateral;
        let roadSpeed = supportClimbSpeed;
        if (previousCenter !== null) {
          const dx = x - previousCenter.x;
          const dz = z - previousCenter.z;
          const forwardTravel = sin * dx + cos * dz;
          const lateralTravel = cos * dx - sin * dz;
          const priorRise = this.groundSlope * forwardTravel + this.groundBank * lateralTravel;
          const currentRise = (slope ?? this.groundSlope) * forwardTravel +
            (bank ?? this.groundBank) * lateralTravel;
          const minimumRise = Math.min(priorRise, currentRise) - CONTACT_TOLERANCE;
          const maximumRise = Math.max(priorRise, currentRise) + CONTACT_TOLERANCE;
          if (roadStep >= minimumRise && roadStep <= maximumRise) {
            roadSpeed = roadStep / dt;
          }
        }
        const priorSpeed = this.roadClimbSpeed ?? supportClimbSpeed;
        this.roadClimbSpeed = priorSpeed + (roadSpeed - priorSpeed) *
          (1 - Math.exp(-dt / ROAD_SPEED_FILTER_TIME));
      } else {
        this.roadClimbSpeed = null;
      }
      if (!wasGrounded) {
        const impactSpeed = landing
          ? Math.min(0, projectedVelocity - (slope ?? 0) * speed - (bank ?? 0) * lateral)
          : projectedVelocity;
        this.heave.velocity += Math.max(-5, impactSpeed * 0.32);
      } else {
        const heightChange = support - y - this.verticalSpeed * dt;
        this.heave.value -= Math.max(-0.12, Math.min(0.12, heightChange));
      }
      this.grounded = true;
      this.launchOffset = 0;
      this.rideHeight = support;
      // Filter discrete polygon seam kinks while continuously grounded, but
      // align immediately on touchdown or initial placement.
      const slopeAlpha = wasGrounded && previousSurface !== null
        ? 1 - Math.exp(-dt / SLOPE_FILTER_TIME)
        : 1;
      if (slope !== null) this.groundSlope += (slope - this.groundSlope) * slopeAlpha;
      if (bank !== null) this.groundBank += (bank - this.groundBank) * slopeAlpha;
      const touches = (height: number | null, right: number, forward: number) =>
        Number(height !== null && height >= support + this.groundSlope * forward + this.groundBank * right - 0.23);
      this.frontContact = (touches(frontRight, FRONT_HALF_TRACK, FRONT_AXLE) +
        touches(frontLeft, -FRONT_HALF_TRACK, FRONT_AXLE)) / 2;
      this.rearContact = (touches(rearRight, REAR_HALF_TRACK, REAR_AXLE) +
        touches(rearLeft, -REAR_HALF_TRACK, REAR_AXLE)) / 2;
      this.verticalSpeed = this.groundSlope * speed + this.groundBank * lateral;
      this.pitch.step(Math.atan(this.groundSlope), 18, 0.92, dt);
      this.roll.step(Math.atan(this.groundBank), 20, 0.9, dt);
      y = support;
    } else {
      this.pendingFlight = null;
      this.centerContact = null;
      this.roadClimbSpeed = null;
      if (overCrest) projectedVelocity = crestVelocity;
      if (this.grounded) {
        if (speed >= 20) {
          const launchSpeed = this.gapLaunchSpeed(x, y, z, sin, cos, speed, lateral, probe);
          projectedVelocity = Math.max(projectedVelocity, launchSpeed);
        }
        this.launchOffset = this.pitch.value - Math.atan2(projectedVelocity, Math.abs(speed));
      }
      this.grounded = false;
      this.frontContact = 0;
      this.rearContact = 0;
      this.verticalSpeed = projectedVelocity;
      this.launchOffset *= Math.exp(-3 * dt);
      const airPitch = Math.max(-0.48, Math.min(0.48, Math.atan2(this.verticalSpeed, Math.max(5, Math.abs(speed)))));
      this.pitch.step(airPitch + this.launchOffset, 12, 0.9, dt);
      this.roll.step(0, 7, 0.9, dt);
      y += projectedVelocity * dt;
    }
    this.heave.step(0, 26, 0.65, dt);
    this.heave.value = Math.max(-0.16, Math.min(0.16, this.heave.value));
    return y;
  }

  private hasContinuousDescent(x: number, y: number, z: number, sin: number, cos: number,
    speed: number, lateral: number, deckSpeed: number, probe: GroundProbe) {
    const planar = Math.hypot(speed, lateral);
    const wheelbase = FRONT_AXLE - REAR_AXLE;
    for (const distance of [wheelbase, 2 * wheelbase]) {
      const travelTime = distance / planar;
      const expected = y + deckSpeed * travelTime;
      const height = probe(x + (sin * speed + cos * lateral) * travelTime,
        z + (cos * speed - sin * lateral) * travelTime, expected, expected + LANDING_REACH);
      if (height === null || Math.abs(height - expected) > LANDING_REACH) return false;
    }
    return true;
  }

  private gapLaunchSpeed(
    x: number, y: number, z: number, sin: number, cos: number, speed: number, lateral: number, probe: GroundProbe,
  ) {
    const planarSpeed = Math.hypot(speed, lateral);
    const directionX = (sin * speed + cos * lateral) / planarSpeed;
    const directionZ = (cos * speed - sin * lateral) / planarSpeed;
    let gapStart = 0;
    for (let distance = 1; distance <= GAP_PROBE_DISTANCE; distance += 0.5) {
      const landing = probe(x + directionX * distance, z + directionZ * distance, y, y + MAX_STEP_UP);
      if (landing === null || landing < y - 1.1) {
        if (!gapStart) gapStart = distance;
        continue;
      }
      if (!gapStart) {
        if (distance >= 3) break;
        continue;
      }
      if (distance - gapStart < 3) break;
      const flightTime = distance / planarSpeed * 1.08;
      const velocity = Math.max(0.3, (landing - y + 0.28) / flightTime + GRAVITY * flightTime / 2);
      // Bound gap assistance by apex height above the lip.
      return velocity ** 2 / (2 * GRAVITY) <= MAX_GAP_APEX ? velocity : -Infinity;
    }
    return -Infinity;
  }
}
