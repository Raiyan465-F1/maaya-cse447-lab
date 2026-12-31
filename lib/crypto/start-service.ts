/** Starts the Python crypto service on a free port. Only for tests and scripts. */
import { once } from "node:events";
import { createServer } from "node:net";
import type { AddressInfo } from "node:net";
import { spawnPython } from "../../scripts/python.mjs";
import { blindIndex } from "./client";

async function freePort() {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, "close");
  return port;
}

export async function startService(keys: NodeJS.Dict<string>) {
  const port = await freePort();
  process.env.CRYPTO_SERVICE_URL = `http://127.0.0.1:${port}`;
  process.env.CRYPTO_SERVICE_SECRET = keys.CRYPTO_SERVICE_SECRET;
  const service = spawnPython(
    ["-m", "uvicorn", "crypto_service.main:app", "--host", "127.0.0.1", "--port", String(port), "--log-level", "warning"],
    { env: { ...process.env, ...keys } },
  );

  for (let attempt = 0; ; attempt += 1) {
    try {
      await blindIndex("ready", "");
      return service;
    } catch (error) {
      if (attempt === 100 || service.exitCode !== null) {
        service.kill();
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
}
