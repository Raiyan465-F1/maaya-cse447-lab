/** Starts the Python crypto service and Maaya together:  npm run dev:all */
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseEnv } from "node:util";
import { root, spawnPython } from "./python.mjs";

const PORT = "8447";
const keyFile = path.join(root, ".env.crypto.local");
if (!existsSync(keyFile)) {
  console.error("No master keys yet. Run: npm run crypto:keys");
  process.exit(1);
}
const keys = parseEnv(readFileSync(keyFile, "utf8"));

// 127.0.0.1 keeps the service unreachable from other computers.
const service = spawnPython(
  ["-m", "uvicorn", "crypto_service.main:app", "--host", "127.0.0.1", "--port", PORT, "--no-access-log"],
  { env: { ...process.env, ...keys } },
);

// Maaya gets only the shared secret, never the master keys.
const next = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "--turbopack"], {
  cwd: root,
  stdio: "inherit",
  env: {
    ...process.env,
    CRYPTO_SERVICE_URL: `http://127.0.0.1:${PORT}`,
    CRYPTO_SERVICE_SECRET: keys.CRYPTO_SERVICE_SECRET,
  },
});

// If either one stops, stop the other too.
const children = [service, next];
function stop(code) {
  for (const child of children) child.kill();
  process.exit(code);
}
for (const child of children) child.on("exit", (code) => stop(code ?? 1));
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => stop(0));
