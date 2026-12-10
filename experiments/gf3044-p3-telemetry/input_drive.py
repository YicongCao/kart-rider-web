"""GF3044 P3-A scenario input driver (SendInput + pointer protection).

Runs on nvidia-yes. Plays a key timeline while capture_runner.py logs the
hooks. Reuses the P1 `capture_sr_holdout.py` approach (keybd_event + cursor
guard): before starting and before every action, the cursor must not have
moved since the previous sample. If it moves (>25 px) or the game window
loses the foreground, the run aborts and releases all held keys.

Timeline file: JSON list of [t, key, down] where key in
  up(0x26) down-arrow? NO: arrow keys as in the old script:
    up=0x26, left=0x25, right=0x27, shift=0x10, enter=0x0D, esc=0x1B, r=0x52
Use virtual keys (VK) exactly like capture_sr_holdout.py.

Usage:
  python input_drive.py --timeline tl.json --markers out.markers.jsonl
      [--lead 1.5] [--window "PopKart Client"|"KartRider"]
"""
import argparse
import ctypes as C
from ctypes import wintypes as W
import json
import sys
import time

u = C.windll.user32
u.SetProcessDPIAware()
u.GetForegroundWindow.restype = W.HWND

KEYS = {
    "up": 0x26, "down": 0x28, "left": 0x25, "right": 0x27, "shift": 0x10,
    "enter": 0x0D, "esc": 0x1B, "r": 0x52, "ctrl": 0x11, "f5": 0x74,
}


def cursor():
    pt = W.POINT()
    u.GetCursorPos(C.byref(pt))
    return pt.x, pt.y


def fg_title():
    hw = u.GetForegroundWindow()
    buf = C.create_unicode_buffer(256)
    u.GetWindowTextW(hw, buf, 256)
    return buf.value


def key(vk, down):
    code = u.MapVirtualKeyW(vk, 0)
    u.keybd_event(vk, code, 0 if down else 2, 0)


class Guard:
    def __init__(self, expected_title=None, enabled=True):
        self.last = cursor()
        self.expected_title = expected_title
        self.enabled = enabled

    def check(self):
        if not self.enabled:
            return
        now = cursor()
        moved = abs(now[0] - self.last[0]) + abs(now[1] - self.last[1]) > 25
        self.last = now
        if moved:
            raise InterruptedError("pointer moved; user may be active - aborting")
        if self.expected_title:
            title = fg_title()
            if title and self.expected_title.lower() not in title.lower():
                raise InterruptedError(f"foreground left: {title!r}")


def play(timeline, guard, markers, lead):
    base = time.perf_counter() + lead
    held = set()
    mf = open(markers, "a", encoding="utf8") if markers else None

    def mark(text):
        line = json.dumps(
            {"marker": text, "ms": int(time.time() * 1000)},
            ensure_ascii=False,
        )
        print("MARK", line, flush=True)
        if mf:
            mf.write(line + "\n")
            mf.flush()

    try:
        for (t, name, down) in timeline:
            while True:
                wait = base + t - time.perf_counter()
                if wait <= 0:
                    break
                time.sleep(min(0.05, wait))
            guard.check()
            if name not in KEYS:
                raise ValueError(f"unknown key {name!r}")
            if down:
                held.add(name)
            key(KEYS[name], bool(down))
            mark(f"key {name} {'down' if down else 'up'} t={t:.3f}")
            if not down:
                held.discard(name)
    finally:
        for name in list(held):
            key(KEYS[name], False)
            mark(f"release {name}")
        if mf:
            mf.close()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--timeline", required=True)
    ap.add_argument("--markers", default=None)
    ap.add_argument("--lead", type=float, default=1.5)
    ap.add_argument("--window", default=None)
    ap.add_argument("--no-guard", action="store_true", help="disable pointer/foreground guard (attended automation)")
    args = ap.parse_args()

    with open(args.timeline, "r", encoding="utf8") as fh:
        timeline = json.load(fh)
    guard = Guard(args.window, enabled=not args.no_guard)
    guard.check()
    time.sleep(1.0)
    guard.check()
    play(timeline, guard, args.markers, args.lead)


if __name__ == "__main__":
    main()
