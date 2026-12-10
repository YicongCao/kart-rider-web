import { createServer as createNetServer, type AddressInfo } from "node:net";
import { resolve } from "node:path";
import { createServer, type UserConfig, type ViteDevServer } from "vite";

async function allocateTestPort(): Promise<number> {
  const probe = createNetServer();
  await new Promise<void>((resolveProbe, rejectProbe) => {
    probe.once("error", rejectProbe);
    probe.listen(0, "127.0.0.1", () => resolveProbe());
  });
  const address = probe.address() as AddressInfo;
  const port = address.port;
  await new Promise<void>((resolveClose, rejectClose) => {
    probe.close((error) => error ? rejectClose(error) : resolveClose());
  });
  // The user's dev server owns 5173. Never let an OS allocation fall there.
  return port === 5173 ? allocateTestPort() : port;
}

/**
 * Start a test-only Vite server on an explicit ephemeral port. strictPort makes
 * a port-allocation race fail loudly instead of silently moving to 5173. The
 * cache lives under this worktree's node_modules so tests cannot reuse another
 * checkout's optimized modules.
 */
export async function startIsolatedVite(
  cacheName: string,
  config: UserConfig = {},
): Promise<ViteDevServer> {
  const port = await allocateTestPort();
  const server = await createServer({
    logLevel: "silent",
    ...config,
    cacheDir: resolve(process.cwd(), "node_modules/.vite-test-cache", cacheName),
    server: {
      ...config.server,
      host: "127.0.0.1",
      port,
      strictPort: true,
      hmr: false,
      watch: null,
    },
  });
  try {
    await server.listen();
  } catch (error) {
    await server.close().catch(() => {});
    throw new Error(`测试端口 ${port} 不可用（strictPort）`, { cause: error });
  }
  const listening = server.httpServer?.address();
  if (listening && typeof listening === "object" && listening.port === 5173) {
    await server.close();
    throw new Error("测试服务器拒绝绑定用户开发端口 5173");
  }
  return server;
}
