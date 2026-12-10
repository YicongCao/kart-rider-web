import { defineConfig } from "playwright/test";

/* The main config only discovers tests/. Keep A/B/experiment specs opt-in. */
export default defineConfig({
  testDir: ".",
});
