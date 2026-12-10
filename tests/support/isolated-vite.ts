import { createServer as createNetServer } from "node:net";
import { expect } from "playwright/test";
import { createServer, type ViteDevServer } from "vite";

async function pickLoopbackPort() {
  const probe = createNetServer();
  await new Promise<void>((resolve, reject) => {
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", resolve);
  });
  const address = probe.address();
  await new Promise<void>((resolve, reject) => {
    probe.close((error) => (error ? reject(error) : resolve()));
  });
  if (!address || typeof address === "string") {
    throw new Error("could not allocate a loopback port for the test Vite server");
  }
  return address.port;
}

/**
 * Vite treats `server.port = 0` as its default 5173 instead of asking the OS
 * for an ephemeral port. Pick a free loopback port first, then assert the
 * listener really uses it so tests never share the developer's Vite server.
 */
export async function startIsolatedVite(): Promise<{
  vite: ViteDevServer;
  port: number;
  url: string;
}> {
  const port = await pickLoopbackPort();
  expect(port).not.toBe(5173);
  const vite = await createServer({
    logLevel: "silent",
    optimizeDeps: { noDiscovery: true, include: [] },
    server: {
      host: "127.0.0.1",
      port,
      strictPort: true,
      hmr: false,
      watch: null,
    },
  });
  await vite.listen();
  const address = vite.httpServer?.address();
  expect(address, "Vite httpServer.address()").toMatchObject({
    address: "127.0.0.1",
    port,
  });
  const actualPort = (address as { port: number }).port;
  expect(actualPort).not.toBe(5173);
  const url = `http://127.0.0.1:${actualPort}/`;
  expect(vite.resolvedUrls?.local).toContain(url);
  console.log(`[tests] isolated Vite ${url}`);
  return { vite, port: actualPort, url };
}
