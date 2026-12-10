"""Count calls to the two P3563 ChaseCameraman 4-arg virtual candidates."""
import argparse
import json
import time

import frida

from input_drive import key


JS = r"""
const targets = [0xb85fb0, 0xb888b0, 0xb89440];
const state = {};
for (const address of targets) {
  const name = "0x" + address.toString(16);
  state[name] = {count: 0, samples: []};
  Interceptor.attach(ptr(address), {
    onEnter(args) {
      const entry = state[name];
      entry.count += 1;
      if (entry.samples.length < 4) {
        entry.samples.push({
          target: name,
          ecx: this.context.ecx.toString(),
          args: [args[0].toString(), args[1].toString(),
                 args[2].toString(), args[3].toString()],
        });
      }
    },
  });
}
rpc.exports = {
  counts() { return state; },
};
"""


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--pid", type=int, required=True)
    parser.add_argument("--seconds", type=float, default=12.0)
    parser.add_argument("--press-f5", action="store_true")
    args = parser.parse_args()

    session = frida.attach(args.pid)
    script = session.create_script(JS)
    script.on(
        "message",
        lambda message, data: print(json.dumps(message, ensure_ascii=False)),
    )
    script.load()
    if args.press_f5:
        time.sleep(1.0)
        key(0x74, True)
        time.sleep(0.08)
        key(0x74, False)
    time.sleep(args.seconds)
    print(json.dumps(script.exports_sync.counts(), indent=2, ensure_ascii=False))
    session.detach()


if __name__ == "__main__":
    main()
