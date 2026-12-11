import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

function mulberry32(seed) {
  let value = seed >>> 0;
  return () => {
    value += 0x6d2b79f5;
    let t = value;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const random = mulberry32(0x3044);
const between = (minimum, maximum) => minimum + (maximum - minimum) * random();
const states = [];

const targets = {
  cotton1: [
    [-0.8075599670410156, -0.90889573097229, 0.00045736136962659657],
    [0.8075600266456604, 0.7999263405799866, 0.8128437399864197],
  ],
  cotton6: [
    [-0.8389550447463989, -1.2145220041275024, 0.0011477144435048103],
    [0.8389550447463989, 1.1202284097671509, 1.0175925493240356],
  ],
  panda2: [
    [-0.7774195075035095, -1.1222796440124512, -0.0011050701141357422],
    [0.7774195075035095, 0.8332416415214539, 0.9464914202690125],
  ],
  shefferV1: [
    [-0.7625786066055298, -1.251391053199768, -0.001299157738685608],
    [0.7625786066055298, 0.8809256553649902, 0.7918424606323242],
  ],
};
for (const [name, [min, max]] of Object.entries(targets)) {
  states.push({ name: `target-${name}`, min, max });
}

for (let index = 0; index < 320; index++) {
  const minX = between(-1.5, -0.2);
  const maxX = between(0.2, 1.5);
  const minY = between(-1.8, -0.3);
  const maxY = between(0.3, 1.6);
  states.push({
    name: `random-${String(index).padStart(3, "0")}`,
    min: [minX, minY, between(-0.2, 0.2)],
    max: [maxX, maxY, between(0.2, 1.4)],
  });
}

for (let index = 0; index < 80; index++) {
  const minX = -between(1.0, 2.2);
  const maxX = between(1.0, 2.2);
  states.push({
    name: `clamp-${String(index).padStart(3, "0")}`,
    min: [minX, -between(0.5, 1.5), 0],
    max: [maxX, between(0.5, 1.5), 1],
  });
}

for (const [index, width] of [0.979, 0.98, 0.981, 0.9799999].entries()) {
  states.push({
    name: `threshold-${index}`,
    min: [-width / 2, -1, 0],
    max: [width / 2, 1, 1],
  });
}

writeFileSync(
  join(here, "states.json"),
  `${JSON.stringify({ dumpSha256: "7aa1c9d9ba6ae63c77944b0eb7be68635825d3fe61b7e0aebfecd6c6fb6e895f", states }, null, 1)}\n`,
);
console.log(`wrote ${states.length} states`);
