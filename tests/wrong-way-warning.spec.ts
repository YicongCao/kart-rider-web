import { expect, test } from "playwright/test";
import { drivingWrongWay, WrongWayWarning } from "../src/ui/wrong-way-warning";

const course = [0, 0, 2] as const;
const reverse = { yaw: Math.PI, pitch: 0, vx: 0, vy: 0, vz: -20 / 3.6 };
const straight = { ...reverse, yaw: 0, vz: 10 };

test("wrong way requires both a 120° turn and 20 km/h of reverse world velocity", () => {
  expect(drivingWrongWay(course, { ...reverse, yaw: 2 * Math.PI / 3 })).toBe(true);
  expect(drivingWrongWay(course, { ...reverse, yaw: 119 * Math.PI / 180 })).toBe(false);
  expect(drivingWrongWay(course, { ...reverse, yaw: 0 })).toBe(false);
  expect(drivingWrongWay(course, { ...reverse, vz: 20 })).toBe(false);
  expect(drivingWrongWay(course, { ...reverse, vx: 50, vz: -19.99 / 3.6 })).toBe(false);
  expect(drivingWrongWay([0, 0, 0], reverse)).toBe(false);
  expect(drivingWrongWay([0, 3, 4], { ...reverse, vy: -6, vz: -4 })).toBe(true);
  expect(drivingWrongWay([0, 3, 4], { ...reverse, vy: 6, vz: -8 })).toBe(false);
});

test("wrong-way cues use race time and reject short turns, duplicate frames and stale state", () => {
  const events: (boolean | string)[] = [];
  const warning = new WrongWayWarning(
    { setWrongWay: active => events.push(active) },
    { sfx: name => events.push(name) },
  );
  warning.update(0, course, reverse);
  warning.update(999, course, reverse);
  warning.update(1_000, course, straight);
  warning.update(1_100, course, reverse);
  warning.update(2_099, course, reverse);
  warning.update(2_099, course, straight);
  expect(events).toEqual([]);
  warning.update(2_100, course, reverse);
  warning.update(2_100, course, reverse);
  warning.update(4_000, course, reverse);
  warning.update(4_100, course, straight);
  warning.update(4_399, course, reverse);
  warning.update(4_500, course, straight);
  warning.update(4_799, course, straight);
  expect(events).toEqual([true, "wrongWay"]);
  warning.update(4_800, course, straight);
  expect(events.at(-1)).toBe(false);
  warning.update(5_000, course, reverse);
  warning.update(5_900, course, reverse);
  warning.update(5_500, course, reverse);
  warning.update(6_000, course, reverse);
  expect(events).toHaveLength(3);
  warning.update(6_500, course, reverse);
  warning.update(6_499, course, reverse);
  expect(events).toEqual([true, "wrongWay", false, true, "wrongWay", false]);
  warning.reset();
  warning.update(7_500, course, reverse, false);
  expect(events).toHaveLength(6);
  warning.update(8_500, course, reverse, false);
  warning.reset();
  expect(events.slice(6)).toEqual([true, false]);
});
