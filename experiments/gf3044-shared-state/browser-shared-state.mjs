#!/usr/bin/env node
/*
 * Offline browser experiment: start a dedicated Vite server on 4381
 * (strictPort, isolated cache) and load one shared WASM instance in Chromium.
 * The page proves one instantiation, one memory export, no imports, a short
 * continuous run, two-slot isolation and reset zeroing.
 *
 * Usage: node experiments/gf3044-shared-state/browser-shared-state.mjs
 */
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { chromium } from "playwright";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "..", "..");
const cacheDir = join(tmpdir(), `gf3044-shared-state-vite-${process.pid}`);
const PORT = 4381;

let server;
let browser;
try {
  server = await createServer({
    root: repo,
    cacheDir,
    logLevel: "error",
    server: {
      host: "127.0.0.1",
      port: PORT,
      strictPort: true,
      hmr: false,
    },
  });
  await server.listen();
  const address = server.httpServer?.address();
  const port = typeof address === "object" && address ? address.port : null;
  if (port !== PORT) {
    throw new Error(`Vite bound ${port}, expected ${PORT}`);
  }

  /* Use the installed Chrome when the workspace's Playwright browser bundle
     is not present. This stays local and headless. */
  browser = await chromium.launch({ headless: true, channel: "chrome" });
  const page = await browser.newPage();
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error") pageErrors.push(message.text());
  });
  await page.goto(
    `http://127.0.0.1:${PORT}/experiments/gf3044-shared-state/browser-check.html`,
    { waitUntil: "load" },
  );
  await page.waitForFunction(
    () => window.__gf3044SharedStateResult,
    null,
    { timeout: 30000 },
  );
  const result = await page.evaluate(() => window.__gf3044SharedStateResult);
  result.pageErrors = pageErrors;
  result.vitePort = port;
  result.ok = result.ok === true && pageErrors.length === 0;
  writeFileSync(
    join(here, "browser-results.json"),
    JSON.stringify(result, null, 2),
  );
  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) process.exitCode = 1;
} finally {
  await browser?.close();
  await server?.close();
}
