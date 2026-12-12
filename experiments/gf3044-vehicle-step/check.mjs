import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";

const bytes = readFileSync(new URL("./gf3044-vehicle-step.wasm", import.meta.url));
const { instance: { exports: api } } = await WebAssembly.instantiate(bytes);
assert.deepEqual([api.version(), api.size(), api.capacity()], [1, 2016, 250]);
const words = new Uint32Array(api.memory.buffer, api.offset(), api.size() / 4);
let vectors = 0, exact = 0, maxUlp = 0, compared = 0, firstDifference;
for await (const line of createInterface({ input: process.stdin })) {
  const expected = JSON.parse(line);
  assert.equal(expected.length, 4 + 2 * expected[3]);
  words.fill(0xffffffff);
  words.set(expected.slice(0, 2));
  assert.equal(api.replay(), 1);
  for (let index = 2; index < expected.length; index++) {
    compared++;
    if (index >= 5 && index % 2) maxUlp = Math.max(maxUlp, Math.abs(words[index] - expected[index]));
    if (words[index] === expected[index]) exact++;
    else firstDifference ??= { vectors, index, expected: expected[index], actual: words[index] };
  }
  vectors++;
}
console.log({ vectors, compared, exact, maxUlp, firstDifference });
assert.equal(vectors, 639);
assert.equal(exact, compared);
