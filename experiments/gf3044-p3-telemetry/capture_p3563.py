"""P3563 real-machine telemetry runner (Frida 17 Python API, read-only).

Usage on nvidia-yes:
  python capture_p3563.py --pid 23252 --scenario straight \
      --out C:\\Users\\iDiot\\gf3044-p3\\straight.jsonl --duration 30

Optional --drive <path.json> enables the waypoint driver.  It reads the same
per-call rows that are written to JSONL, sends arrow keys through
input_drive.key(), and gates full-rate logging to the interesting part of the
lap (--gate-s).  The driver never writes process memory.
"""
import argparse
import bisect
import json
import math
import os
import sys
import threading
import time

import frida

from input_drive import KEYS, key

HERE = os.path.dirname(os.path.abspath(__file__))


class Waypoints:
    """AI racing line in P3563 ground coordinates (X, Y, cumulative s)."""

    def __init__(self, payload):
        self.points = payload["points"]
        self.turnin_s = float(payload["turnin_s"])
        self.turnin_route_s = float(payload["turnin_route_s"])
        self.lap_length = float(payload["lap_length"])
        self.route = payload.get("route") or []
        self._s = [point[2] for point in self.points]
        self._route_s = [point[2] for point in self.route]
        self.curvature = self._curvature()
        self.speed_cap = [
            math.sqrt(22.0 / max(c, 1e-5)) for c in self.curvature
        ]

    def _curvature(self):
        points = self.points
        count = len(points)
        result = [0.0] * count
        for index in range(3, count - 3):
            ax = points[index][0] - points[index - 3][0]
            ay = points[index][1] - points[index - 3][1]
            bx = points[index + 3][0] - points[index][0]
            by = points[index + 3][1] - points[index][1]
            angle = abs(math.atan2(ax * by - ay * bx, ax * bx + ay * by))
            distance = self._s[index + 3] - self._s[index - 3]
            result[index] = angle / distance if distance > 0 else 0.0
        return result

    def nearest(self, x, y, hint):
        best_index = hint
        best_distance = float("inf")
        low = max(0, hint - 30)
        high = min(len(self.points), hint + 60)
        for index in range(low, high):
            dx = self.points[index][0] - x
            dy = self.points[index][1] - y
            distance = dx * dx + dy * dy
            if distance < best_distance:
                best_distance = distance
                best_index = index
        if best_distance > 40.0 * 40.0:
            for index in range(len(self.points)):
                dx = self.points[index][0] - x
                dy = self.points[index][1] - y
                distance = dx * dx + dy * dy
                if distance < best_distance:
                    best_distance = distance
                    best_index = index
        return best_index, math.sqrt(best_distance)

    def at_s(self, s):
        index = bisect.bisect_left(self._s, s)
        index = min(max(index, 0), len(self.points) - 1)
        return self.points[index]

    def route_at_s(self, s):
        if not self.route:
            return self.at_s(s)
        index = bisect.bisect_left(self._route_s, s)
        index = min(max(index, 0), len(self.route) - 1)
        return self.route[index]

    def nearest_route_s(self, x, y, hint):
        if not self.route:
            return 0.0, hint, 0.0
        best_index = hint
        best_distance = float("inf")
        for index in range(
            max(0, hint - 30), min(len(self.route), hint + 60)
        ):
            dx = self.route[index][0] - x
            dy = self.route[index][1] - y
            distance = dx * dx + dy * dy
            if distance < best_distance:
                best_distance = distance
                best_index = index
        if best_distance > 40.0 * 40.0:
            for index in range(len(self.route)):
                dx = self.route[index][0] - x
                dy = self.route[index][1] - y
                distance = dx * dx + dy * dy
                if distance < best_distance:
                    best_distance = distance
                    best_index = index
        return self.route[best_index][2], best_index, math.sqrt(best_distance)

    def lookahead_limit(self, s, ahead_m):
        start = bisect.bisect_left(self._s, s + 4.0)
        end = bisect.bisect_left(self._s, s + ahead_m)
        end = min(max(end, start + 1), len(self.speed_cap))
        return min(self.speed_cap[start:end] or [999.0])


class Driver:
    """Pure-pursuit driver plus the scripted corner-11 drift sequence."""

    def __init__(self, path_payload, log_path, cruise, gate_s, turnin_lead):
        self.path = Waypoints(path_payload)
        self.turnin_s = self.path.turnin_s - turnin_lead
        self.cruise = cruise
        self.gate_s = gate_s
        self.log = open(log_path, "w", encoding="utf8")
        self.lock = threading.Lock()
        self.latest = None
        self.held = set()
        self.index = 0
        self.s = 0.0
        self.route_index = 0
        self.route_s = 0.0
        self.offset = 0.0
        self.phase = "run"
        self.phase_started = 0.0
        self.started = time.time()
        self.done = threading.Event()
        self.full_rate = False
        self.message = "waiting"
        self.last_progress = (0.0, time.time())
        self.stuck_since = None
        self.recover_until = 0.0
        self.thread = threading.Thread(target=self._run, daemon=True)
        self.thread.start()

    def update(self, row):
        with self.lock:
            self.latest = row

    def _mark(self, text):
        line = {"marker": text, "ms": int(time.time() * 1000)}
        self.log.write(json.dumps(line, ensure_ascii=False) + "\n")
        self.log.flush()

    def _set_key(self, name, down):
        if down == (name in self.held):
            return
        key(KEYS[name], down)
        if down:
            self.held.add(name)
        else:
            self.held.discard(name)
        self._mark("key %s %s" % (name, "down" if down else "up"))

    def _release_all(self):
        for name in list(self.held):
            self._set_key(name, False)

    def _abort(self, reason):
        if self.done.is_set():
            return
        self.message = "abort: " + reason
        self._mark("driver abort: " + reason)
        self._release_all()
        self.done.set()

    def _steer(self, fwd, yaw_rate, target):
        dx = target[0] - self.pos[0]
        dy = target[1] - self.pos[1]
        length = math.hypot(dx, dy)
        if length < 1e-6:
            return
        dx /= length
        dy /= length
        fx, fy = fwd[0], fwd[1]
        norm = math.hypot(fx, fy)
        if norm < 1e-6:
            return
        fx /= norm
        fy /= norm
        error = math.atan2(fx * dy - fy * dx, fx * dx + fy * dy)
        error -= 0.18 * yaw_rate
        if error < -0.030:
            if "left" in self.held:
                self._set_key("left", False)
            if "right" not in self.held:
                self._set_key("right", True)
        elif error > 0.030:
            if "right" in self.held:
                self._set_key("right", False)
            if "left" not in self.held:
                self._set_key("left", True)
        elif abs(error) < 0.010:
            self._set_key("left", False)
            self._set_key("right", False)
        return error

    def _speed(self, speed, limit):
        if speed < limit - 1.0:
            self._set_key("down", False)
            self._set_key("up", True)
        elif speed > limit + 1.5:
            self._set_key("up", False)
            if speed > limit + 3.0:
                self._set_key("down", True)
        elif speed < limit + 0.5:
            self._set_key("down", False)

    def _run(self):
        while not self.done.is_set():
            time.sleep(1 / 30.0)
            with self.lock:
                row = self.latest
            if not row or "pos" not in row:
                continue
            self.pos = row["pos"]
            fwd = row["fwd"]
            speed = float(row.get("speed", 0.0))
            yaw_rate = float(row.get("yaw_rate", 0.0))
            if not self.started:
                continue
            index, offset = self.path.nearest(self.pos[0], self.pos[1], self.index)
            self.index = index
            self.offset = offset
            self.s = self.path.points[index][2]
            self.route_s, self.route_index, _ = self.path.nearest_route_s(
                self.pos[0], self.pos[1], self.route_index
            )
            now = time.time()
            elapsed = now - self.started
            if self.phase == "run":
                self.full_rate = self.s >= self.gate_s
                if self.s >= 3350.0:
                    self.phase = "descent"
                    self.phase_started = now
                    self._mark("phase descent")
                    self._set_key("down", False)
                    self._set_key("up", True)
                else:
                    limit = min(
                        self.cruise, self.path.lookahead_limit(self.s, 50.0)
                    )
                    target = self.path.at_s(self.s + 10.0 + 0.55 * speed)
                    error = self._steer(fwd, yaw_rate, target)
                    self._speed(speed, limit)
                    self._write_tick(now, speed, error, limit)
            elif self.phase == "descent":
                self.full_rate = True
                self._set_key("up", True)
                self._set_key("down", False)
                target = self.path.route_at_s(
                    self.route_s + 10.0 + 0.55 * speed
                )
                error = self._steer(fwd, yaw_rate, target)
                self._write_tick(now, speed, error, 999.0)
                if self.route_s >= self.path.turnin_route_s:
                    self.phase = "drift"
                    self.phase_started = now
                    self._mark(
                        "phase drift turnin route_s=%.1f s_ai=%.1f"
                        % (self.route_s, self.s)
                    )
                    self._set_key("left", False)
                    self._set_key("right", False)
                    self._set_key("right", True)
                    self._set_key("shift", True)
            elif self.phase == "drift":
                elapsed_drift = now - self.phase_started
                if elapsed_drift >= 0.95 and "right" in self.held:
                    self._set_key("right", False)
                    self._set_key("left", True)
                if elapsed_drift >= 1.10:
                    self._set_key("shift", False)
                if elapsed_drift >= 1.50:
                    self._set_key("left", False)
                self._write_tick(now, speed, None, 999.0)
                if elapsed_drift >= 1.60:
                    self.phase = "recover"
                    self.phase_started = now
                    self._set_key("up", False)
                    self._set_key("down", True)
                    self._mark("phase recover")
            elif self.phase == "recover":
                self.full_rate = True
                if now - self.phase_started >= 2.0:
                    self._release_all()
                    self.phase = "done"
                    self.message = "done s=%.1f" % self.s
                    self._mark("driver done s=%.1f" % self.s)
                    self.done.set()
                self._write_tick(now, speed, None, 999.0)
            else:
                self.full_rate = True
                self._release_all()
                self.done.set()
            if self.phase in ("run", "descent") and offset > 35.0:
                self._abort("off path %.1f m" % offset)
            if self.phase in ("run", "descent"):
                if self.s > self.last_progress[0] + 2.0:
                    self.last_progress = (self.s, now)
                elif now - self.last_progress[1] > 6.0 and speed < 1.0:
                    self._abort("stuck at s=%.1f" % self.s)
                if elapsed > 20.0 and self.last_progress[0] < 3.0:
                    self._abort("no launch")

    def _write_tick(self, now, speed, error, limit):
        line = {
            "kind": "driver",
            "ms": int(now * 1000),
            "phase": self.phase,
            "s": round(self.s, 3),
            "route_s": round(self.route_s, 3),
            "index": self.index,
            "offset": round(self.offset, 3),
            "speed": round(float(speed), 4),
            "error": None if error is None else round(float(error), 5),
            "limit": round(float(limit), 2),
            "pos": [round(v, 3) for v in self.pos],
            "held": sorted(self.held),
        }
        self.log.write(json.dumps(line, separators=(",", ":")) + "\n")
        self.log.flush()


class LapDriver:
    """Pure-pursuit full-lap driver; no scripted drift."""

    def __init__(self, path_payload, log_path, cruise):
        self.path = Waypoints(path_payload)
        self.cruise = cruise
        self.log = open(log_path, "w", encoding="utf8")
        self.lock = threading.Lock()
        self.latest = None
        self.held = set()
        self.index = 0
        self.s = 0.0
        self.offset = 0.0
        self.started = time.time()
        self.done = threading.Event()
        self.full_rate = True
        self.message = "waiting"
        self.last_progress = (0.0, time.time())
        self.stuck_since = None
        self.recover_until = 0.0
        self.thread = threading.Thread(target=self._run, daemon=True)
        self.thread.start()

    def update(self, row):
        with self.lock:
            self.latest = row

    def _mark(self, text):
        line = {"marker": text, "ms": int(time.time() * 1000)}
        self.log.write(json.dumps(line, ensure_ascii=False) + "\n")
        self.log.flush()

    def _set_key(self, name, down):
        if down == (name in self.held):
            return
        key(KEYS[name], down)
        if down:
            self.held.add(name)
        else:
            self.held.discard(name)
        self._mark("key %s %s" % (name, "down" if down else "up"))

    def _release_all(self):
        for name in list(self.held):
            self._set_key(name, False)

    def _abort(self, reason):
        if self.done.is_set():
            return
        self.message = "abort: " + reason
        self._mark("driver abort: " + reason)
        self._release_all()
        self.done.set()

    def _steer(self, fwd, yaw_rate, target):
        dx = target[0] - self.pos[0]
        dy = target[1] - self.pos[1]
        length = math.hypot(dx, dy)
        if length < 1e-6:
            return 0.0
        dx /= length
        dy /= length
        fx, fy = fwd[0], fwd[1]
        norm = math.hypot(fx, fy)
        if norm < 1e-6:
            return 0.0
        fx /= norm
        fy /= norm
        error = math.atan2(fx * dy - fy * dx, fx * dx + fy * dy)
        error -= 0.18 * yaw_rate
        if error < -0.030:
            if "left" in self.held:
                self._set_key("left", False)
            if "right" not in self.held:
                self._set_key("right", True)
        elif error > 0.030:
            if "right" in self.held:
                self._set_key("right", False)
            if "left" not in self.held:
                self._set_key("left", True)
        elif abs(error) < 0.010:
            self._set_key("left", False)
            self._set_key("right", False)
        return error

    def _speed(self, speed, limit):
        if speed < limit - 1.0:
            self._set_key("down", False)
            self._set_key("up", True)
        elif speed > limit + 1.5:
            self._set_key("up", False)
            if speed > limit + 3.0:
                self._set_key("down", True)
        elif speed < limit + 0.5:
            self._set_key("down", False)

    def _write_tick(self, now, speed, error, limit):
        line = {
            "kind": "driver",
            "ms": int(now * 1000),
            "phase": "lap",
            "s": round(self.s, 3),
            "index": self.index,
            "offset": round(self.offset, 3),
            "speed": round(float(speed), 4),
            "error": None if error is None else round(float(error), 5),
            "limit": round(float(limit), 2),
            "pos": [round(v, 3) for v in self.pos],
            "held": sorted(self.held),
        }
        self.log.write(json.dumps(line, separators=(",", ":")) + "\n")
        self.log.flush()

    def _run(self):
        while not self.done.is_set():
            time.sleep(1 / 30.0)
            with self.lock:
                row = self.latest
            if not row or "pos" not in row:
                continue
            self.pos = row["pos"]
            fwd = row["fwd"]
            speed = float(row.get("speed", 0.0))
            yaw_rate = float(row.get("yaw_rate", 0.0))
            if not self.started:
                continue
            self.index, self.offset = self.path.nearest(
                self.pos[0], self.pos[1], self.index
            )
            self.s = self.path.points[self.index][2]
            now = time.time()
            elapsed = now - self.started
            if elapsed > 15.0 and self.s < 3.0:
                self._abort("no launch")
                continue
            if self.s >= self.path.lap_length - 5.0:
                self._mark("driver lap complete s=%.1f" % self.s)
                self._release_all()
                self.done.set()
                continue
            if now < self.recover_until:
                self._set_key("up", False)
                self._set_key("down", True)
                self._write_tick(now, speed, None, 0.0)
                continue
            self._set_key("down", False)
            limit = min(self.cruise, self.path.lookahead_limit(self.s, 45.0))
            target = self.path.at_s(self.s + 6.0 + 0.35 * speed)
            error = self._steer(fwd, yaw_rate, target)
            self._speed(speed, limit)
            self._write_tick(now, speed, error, limit)
            if self.offset > 45.0:
                self._abort("off path %.1f m" % self.offset)
                continue
            if self.s > self.last_progress[0] + 2.0:
                self.last_progress = (self.s, now)
                self.stuck_since = None
            elif speed < 1.0:
                if self.stuck_since is None:
                    self.stuck_since = now
                elif now - self.stuck_since > 2.0:
                    self._mark("recover reverse at s=%.1f" % self.s)
                    self.recover_until = now + 1.0
                    self.stuck_since = None
            elif now - self.last_progress[1] > 10.0:
                self._abort("stuck at s=%.1f" % self.s)


class QaProxyDriver:
    """Replay the QA decbed26 sequences against a live P3563 trace."""

    DIRECTIONS = ("left", "right", "left")
    SINGLE_EVENTS = (
        (5.2579, "right", True),
        (5.2881, "shift", True),
        (5.6494, "shift", False),
        (5.8828, "right", False),
        (5.9151, "left", True),
        (6.6192, "left", False),
        (6.6204, "up", False),
        (6.6416, "up", True),
        (6.6952, "ctrl", True),
        (6.7778, "ctrl", False),
    )

    def __init__(self, scenario, log_path):
        self.scenario = scenario
        self.log = open(log_path, "w", encoding="utf8")
        self.lock = threading.Lock()
        self.latest = None
        self.held = set()
        self.done = threading.Event()
        self.full_rate = True
        self.message = "waiting"
        self.thread = threading.Thread(target=self._run, daemon=True)
        self.thread.start()

    def update(self, row):
        with self.lock:
            self.latest = row

    def _snapshot(self):
        with self.lock:
            row = self.latest or {}
        return {
            "speed": row.get("speed"),
            "drift_input": row.get("drift_input"),
            "trigger_window": row.get("trigger_window"),
            "linger": row.get("linger"),
            "surface": row.get("surface"),
            "pos": row.get("pos"),
        }

    def _write(self, event, **extra):
        line = {
            "kind": "qa_driver",
            "event": event,
            "ms": time.time_ns() // 1_000_000,
            "perf_ns": time.perf_counter_ns(),
            **extra,
        }
        line.update(self._snapshot())
        self.log.write(json.dumps(line, separators=(",", ":")) + "\n")
        self.log.flush()
        print("QA", json.dumps(line, ensure_ascii=False), flush=True)

    def _set_key(self, name, down, **extra):
        if down == (name in self.held):
            return
        planned_perf_ns = extra.pop("planned_perf_ns", None)
        key(KEYS[name], down)
        if down:
            self.held.add(name)
        else:
            self.held.discard(name)
        actual_perf_ns = time.perf_counter_ns()
        if planned_perf_ns is not None:
            extra["delta_ms"] = round(
                (actual_perf_ns - planned_perf_ns) / 1e6, 3
            )
        self._write("key %s %s" % (name, "down" if down else "up"), **extra)

    def _sleep_until(self, target_ns):
        while True:
            remaining_ns = target_ns - time.perf_counter_ns()
            if remaining_ns <= 0:
                return
            if remaining_ns > 2_000_000:
                time.sleep((remaining_ns - 1_000_000) / 1e9)

    def _wait_for_speed(self, minimum):
        while not self.done.is_set():
            with self.lock:
                row = self.latest
            if row and float(row.get("speed", 0.0)) >= minimum:
                return row
            time.sleep(0.001)
        return None

    def _wait_for_drift_end(self):
        while not self.done.is_set():
            with self.lock:
                row = self.latest
            if row:
                if (
                    int(row.get("drift_input", 0)) == 0
                    and int(row.get("trigger_window", 0)) == 0
                    and float(row.get("linger", 0.0)) <= 0.001
                ):
                    return row
            time.sleep(0.001)
        return None

    def _release_all(self):
        for name in list(self.held):
            self._set_key(name, False, reason="cleanup")

    def _run(self):
        try:
            while not self.done.is_set():
                with self.lock:
                    row = self.latest
                if row and abs(float(row.get("speed", 0.0))) < 0.5:
                    break
                time.sleep(0.001)
            if self.done.is_set():
                return

            self._write("t0_ready")
            if self.scenario == "qa_decbed26_single":
                self._run_single()
            elif self.scenario == "qa_decbed26_linked":
                self._run_linked()
            else:
                raise ValueError("unsupported QA scenario: %s" % self.scenario)
        except Exception as exc:
            self.message = "abort: %s" % exc
            self._write("abort", error=str(exc))
        finally:
            self._release_all()
            self.message = "done" if self.message == "waiting" else self.message
            self._write("done", message=self.message)
            self.done.set()
            self.log.close()

    def _run_single(self):
        # QA timestamps are measured from GO+stationary; its first Up edge is
        # at t=0.0082 s. Keep that offset so the downstream schema is direct.
        t0_ns = time.perf_counter_ns()
        timeline = [(0.0082, "up", True)] + list(self.SINGLE_EVENTS)
        for t_s, name, down in timeline:
            target_ns = t0_ns + int(t_s * 1e9)
            self._sleep_until(target_ns)
            self._set_key(
                name,
                down,
                planned_perf_ns=target_ns,
                t_game_s=t_s,
            )
        self._write(
            "t0_game",
            t0_perf_ns=t0_ns,
            source="first_up_minus_8.2ms",
        )
        self._sleep_until(t0_ns + 10_000_000_000)
        self.message = "single complete"

    def _run_linked(self):
        t0_ns = time.perf_counter_ns()
        self._set_key("up", True, t_game_s=0.0)
        self._write("t0_game", t0_perf_ns=t0_ns, source="first_up")
        self._wait_for_speed(130.0 / 3.6)
        self._write("speed_gate", speed_gate_mps=130.0 / 3.6)
        for index, direction in enumerate(self.DIRECTIONS):
            cycle_ns = time.perf_counter_ns()
            self._write("cycle_begin", cycle=index + 1, direction=direction)
            self._set_key(direction, True, cycle=index + 1)
            self._set_key("shift", True, cycle=index + 1)
            self._sleep_until(cycle_ns + 100_000_000)
            self._set_key(direction, False, cycle=index + 1)
            self._sleep_until(cycle_ns + 110_000_000)
            self._set_key("shift", False, cycle=index + 1)
            self._sleep_until(cycle_ns + 130_000_000)
            self._set_key("up", False, cycle=index + 1)
            self._sleep_until(cycle_ns + 140_000_000)
            self._set_key("up", True, cycle=index + 1)
            self._sleep_until(cycle_ns + 160_000_000)
            self._write("cycle_sample", cycle=index + 1)
            if index < len(self.DIRECTIONS) - 1:
                self._wait_for_drift_end()
                self._sleep_until(time.perf_counter_ns() + 20_000_000)
        self._sleep_until(time.perf_counter_ns() + 3_000_000_000)
        self.message = "linked complete"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--pid", type=int, required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--scenario", default="raw")
    ap.add_argument("--duration", type=float, default=0)
    ap.add_argument("--snap-every", type=int, default=50)
    ap.add_argument("--snap-size", type=int, default=0x1000)
    ap.add_argument("--hook", default=os.path.join(HERE, "hook_p3563.js"))
    ap.add_argument("--drive", default=None, help="waypoint JSON from make_path.py")
    ap.add_argument("--drive-log", default=None, help="driver tick/marker JSONL")
    ap.add_argument("--cruise", type=float, default=38.0)
    ap.add_argument("--gate-s", type=float, default=3200.0)
    ap.add_argument("--turnin-lead", type=float, default=8.0)
    ap.add_argument("--outside-every", type=int, default=50)
    ap.add_argument(
        "--mode",
        choices=["drift", "lap", "qa_decbed26_single", "qa_decbed26_linked"],
        default="drift",
    )
    args = ap.parse_args()

    out_dir = os.path.dirname(os.path.abspath(args.out))
    if out_dir:
        os.makedirs(out_dir, exist_ok=True)

    with open(args.hook, "r", encoding="utf8") as fh:
        hook_source = fh.read()

    device = frida.get_local_device()
    session = device.attach(args.pid)

    driver = None
    drive_log = args.drive_log
    if args.mode.startswith("qa_decbed26_"):
        if not drive_log:
            drive_log = os.path.splitext(args.out)[0] + ".drive.jsonl"
        driver = QaProxyDriver(args.mode, drive_log)
        print(
            "DRIVER mode=%s log=%s" % (args.mode, drive_log),
            flush=True,
        )
    elif args.drive:
        if not drive_log:
            drive_log = os.path.splitext(args.out)[0] + ".drive.jsonl"
        with open(args.drive, "r", encoding="utf8") as fh:
            path_payload = json.load(fh)
        if args.mode == "lap":
            driver = LapDriver(path_payload, drive_log, args.cruise)
        else:
            driver = Driver(
                path_payload,
                drive_log,
                args.cruise,
                args.gate_s,
                args.turnin_lead,
            )
        print(
            "DRIVER path=%s points=%d turnin_route_s=%.1f turnin_s_ai=%.1f"
            % (
                args.drive,
                len(path_payload["points"]),
                driver.path.turnin_route_s,
                getattr(driver, "turnin_s", 0.0),
            ),
            flush=True,
        )

    with open(args.out, "w", encoding="utf8") as out:
        header = {
            "header": {
                "scenario": args.scenario,
                "pid": args.pid,
                "started_ms": int(time.time() * 1000),
                "frida": frida.__version__,
                "hook": os.path.basename(args.hook),
                "snapEvery": args.snap_every,
                "snapSize": args.snap_size,
                "drive": args.drive,
                "cruise": args.cruise,
                "gate_s": args.gate_s,
            }
        }
        out.write(json.dumps(header, separators=(",", ":")) + "\n")
        out.flush()

        def on_message(msg, data):
            if msg.get("type") == "send":
                payload = msg["payload"]
                if driver and payload.get("kind") == "p3563":
                    driver.update(payload)
                write = True
                if (
                    driver
                    and payload.get("kind") == "p3563"
                    and not driver.full_rate
                ):
                    seq = payload.get("seq", 0)
                    write = seq % max(args.outside_every, 1) == 0
                if write:
                    out.write(
                        json.dumps(payload, separators=(",", ":"), ensure_ascii=False)
                        + "\n"
                    )
                    out.flush()
                if "ident" in payload:
                    print("IDENT", json.dumps(payload["ident"], ensure_ascii=False), flush=True)
                if "ready" in payload:
                    print("HOOK-READY", json.dumps(payload, ensure_ascii=False), flush=True)
                if "error" in payload:
                    print("HOOK-ERROR", payload["error"], flush=True)
            elif msg.get("type") == "error":
                print("FRIDA-ERROR", msg.get("description"), flush=True)

        script = session.create_script(hook_source)
        script.on("message", on_message)
        script.load()
        script.post(
            {
                "type": "config",
                "snapEvery": args.snap_every,
                "snapSize": args.snap_size,
            }
        )
        print(
            "RUNNING pid=%d scenario=%s out=%s" % (args.pid, args.scenario, args.out),
            flush=True,
        )
        try:
            started = time.time()
            while True:
                if args.duration > 0 and time.time() - started >= args.duration:
                    break
                if driver and driver.done.is_set():
                    time.sleep(2.0)
                    break
                time.sleep(0.2)
        except KeyboardInterrupt:
            pass

    session.detach()
    print("DONE", args.out, flush=True)


if __name__ == "__main__":
    main()
