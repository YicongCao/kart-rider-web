#!/usr/bin/env node
/*
 * Reproducible call-inventory for the GF3044 REA disassembly dumps.
 *
 * Counts, within a caller-supplied VA range, every `call` instruction and
 * classifies its target as a direct `call 0x...` or an indirect target
 * (`call dword ptr [...]`, `call reg`). Direct targets are de-duplicated.
 *
 * Evidence defaults (override with COUNT_CALLS_DIR):
 *   /private/tmp/rea/A39040.asm  (0xa39040..0xa3bb9f)
 *   /private/tmp/rea/A387C0.asm  (0xa387c0..0xa3903f)
 *   /private/tmp/rea/A34B40.asm  (0xa34b40..0xa35dd3)
 *
 * Usage: node experiments/gf3044-core/count-calls.mjs \
 *          [asm-file [lo-va [hi-va]]]
 */
import { readFileSync } from "node:fs";
import { basename, join } from "node:path";

const dir = process.env.COUNT_CALLS_DIR ?? "/private/tmp/rea";

const files = [
  { name: "A39040.asm", lo: 0xa39040, hi: 0xa3ac52, hiLabel: "main epilogue (ret 4)" },
  { name: "A39040.asm", lo: 0xa39040, hi: 0xa3bb9f, hiLabel: "whole dump file" },
  { name: "A387C0.asm", lo: 0xa387c0, hi: 0xa3903f, hiLabel: "whole dump file" },
  { name: "A34B40.asm", lo: 0xa34b40, hi: 0xa35dd3, hiLabel: "whole dump file" },
];

const custom = process.argv.slice(2);
if (custom.length === 3) {
  files.length = 0;
  files.push({
    name: basename(custom[0]),
    lo: Number.parseInt(custom[1], 16),
    hi: Number.parseInt(custom[2], 16),
    hiLabel: "custom range",
    path: custom[0],
  });
}

for (const spec of files) {
  const path = spec.path ?? join(dir, spec.name);
  const text = readFileSync(path, "utf8");
  let calls = 0;
  let direct = 0;
  const unique = new Set();
  const indirect = new Map();
  for (const line of text.split("\n")) {
    const m = line.match(/^([0-9a-f]{8}):\s+(.*)$/);
    if (!m) continue;
    const addr = Number.parseInt(m[1], 16);
    if (addr < spec.lo || addr > spec.hi) continue;
    const body = m[2];
    if (!/^\s*call\b/.test(body)) continue;
    calls += 1;
    const target = body.match(/\bcall\s+(0x[0-9a-f]+)/);
    if (target) {
      direct += 1;
      unique.add(target[1]);
    } else {
      const kind = body.match(/\bcall\s+(.+)$/)?.[1] ?? "?";
      indirect.set(kind, (indirect.get(kind) ?? 0) + 1);
    }
  }
  const indirectTotal = [...indirect.values()].reduce((a, b) => a + b, 0);
  console.log(
    `${spec.name} [${spec.lo.toString(16)}..${spec.hi.toString(16)}] ` +
      `${spec.hiLabel}:`,
  );
  console.log(`  call instructions: ${calls}`);
  console.log(`  direct call 0x... instructions: ${direct}`);
  console.log(`  unique direct targets: ${unique.size}`);
  console.log(`  indirect calls: ${indirectTotal}`);
  for (const [kind, count] of [...indirect.entries()].sort((a, b) => b[1] - a[1])) {
    console.log(`    ${kind}: ${count}`);
  }
}
