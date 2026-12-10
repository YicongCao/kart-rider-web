#!/usr/bin/env node
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { generateScenarios } from "./scenarios.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const output = join(here, "scenarios.json");
writeFileSync(
  output,
  `${JSON.stringify(
    generateScenarios().map((scenario) => ({
      name: scenario.name,
      frames: scenario.frames.map((frame) => ({
        input: {
          ...frame.input,
          targetPosition: { ...frame.input.targetPosition },
          targetVelocity: { ...frame.input.targetVelocity },
          targetBasis: [...frame.input.targetBasis],
        },
      })),
    })),
    null,
    2,
  )}\n`,
);
console.log(`wrote ${output}`);
