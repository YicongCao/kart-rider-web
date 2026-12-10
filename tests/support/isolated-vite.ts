import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { createServer, type UserConfig, type ViteDevServer } from "vite";

const attempts = 4;
const reservedPorts = new Set([5173, 4178, 4180]);

function reserveLoopbackPort() {
  return new Promise<number>((resolve, reject) => {
    const probe = createNetServer();
    probe.unref();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      if (!address || typeof address === "string") {
        probe.close();
        reject(new Error("failed to reserve a loopback port"));
        return;
      }
      const { port } = address;
      probe.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

/**
 * Runs a Vite server on a port that cannot silently fall back to 5173.
 * Vite treats `server.port: 0` as unset, so tests must reserve a real port
 * first. Each worktree/spec also gets its own dependency cache.
 */
export async function startIsolatedViteServer(
  name: string,
  config: UserConfig = {},
): Promise<ViteDevServer> {
  const worktree = realpathSync(process.cwd());
  const worktreeId = createHash("sha256").update(worktree).digest("hex").slice(0, 16);
  const cacheDir = join(
    tmpdir(),
    "kart-rider-vite-test-cache",
    `${basename(worktree)}-${worktreeId}`,
    name,
  );
  let lastError: unknown;
  for (let attempt = 0; attempt < attempts; attempt++) {
    const port = await reserveLoopbackPort();
    if (reservedPorts.has(port)) continue;
    const server = await createServer({
      ...config,
      cacheDir,
      server: {
        ...(config.server ?? {}),
        host: "127.0.0.1",
        port,
        strictPort: true,
        hmr: false,
        watch: null,
      },
    });
    try {
      await server.listen();
      const address = server.httpServer?.address();
      const actualPort = address && typeof address !== "string" ? address.port : null;
      if (
        actualPort !== port ||
        reservedPorts.has(actualPort ?? 0) ||
        (address && typeof address !== "string" && address.address !== "127.0.0.1")
      ) {
        throw new Error(`Vite bound port ${actualPort ?? "unknown"} instead of reserved port ${port}`);
      }
      return server;
    } catch (error) {
      lastError = error;
      await server.close().catch(() => {});
      if (!/already in use/i.test(String(error))) throw error;
    }
  }
  throw lastError;
}
