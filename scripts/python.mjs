/**
 * Runs the crypto service's own Python (crypto_service/.venv).
 *   node scripts/python.mjs -m unittest ...
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

/**
 * @param {string[]} args
 * @param {import("node:child_process").SpawnOptions} [options]
 */
export function spawnPython(args, options = {}) {
  const bin = process.platform === "win32" ? "Scripts/python.exe" : "bin/python";
  const python = path.join(root, "crypto_service", ".venv", bin);
  if (!existsSync(python)) {
    throw new Error("Python is not set up yet. Follow crypto_service/README.md first.");
  }
  return spawn(python, args, { cwd: root, stdio: "inherit", ...options });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  spawnPython(process.argv.slice(2)).on("exit", (code) => process.exit(code ?? 1));
}
