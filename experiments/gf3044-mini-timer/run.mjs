import { readFileSync } from 'node:fs';

const { instance } = await WebAssembly.instantiate(readFileSync(process.argv[2]));
const { memory, gf3044_a36180: step } = instance.exports;
const data = new DataView(memory.buffer);
const bits = new DataView(new ArrayBuffer(4));
function float32(word) {
  bits.setUint32(0, word, true);
  return bits.getFloat32(0, true);
}

const inputs = JSON.parse(readFileSync(0, 'utf8'));
const outputs = inputs.map(([dt, e44, ad0, ac4, phase]) => {
  const address = step(float32(dt), float32(e44), float32(ad0), float32(ac4), phase);
  if (!address) return null;
  if (address % 4 || address < 0 || address + 16 > data.byteLength) throw Error('Invalid result address');
  return [0, 4, 8, 12].map(offset => data.getUint32(address + offset, true));
});
process.stdout.write(JSON.stringify(outputs));
