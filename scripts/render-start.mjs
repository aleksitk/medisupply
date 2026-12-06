/**
 * Start everything in one process group for a single-port host (Render, Railway…).
 *  - KEYS_BUNDLE (env, JSON {fileName: content}) restores the gitignored Devnet keys
 *    and the signed Intent Mandate, which never go into git.
 *  - Runs policy, agent and courier directly with node (no npm wrappers, to save memory)
 *    and the web app on $PORT; the web app proxies /api/* to the services.
 */
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

const root = process.cwd();

if (process.env.KEYS_BUNDLE) {
  const files = JSON.parse(process.env.KEYS_BUNDLE);
  fs.mkdirSync(path.join(root, "keys"), { recursive: true });
  fs.mkdirSync(path.join(root, "data", "runtime"), { recursive: true });
  for (const [name, content] of Object.entries(files)) {
    const dir = name === "intent-mandate.json" ? path.join(root, "data", "runtime") : path.join(root, "keys");
    // PowerShell's ConvertTo-Json may wrap Get-Content output as { value, PSPath, ... }
    const text = typeof content === "string" ? content : typeof content?.value === "string" ? content.value : JSON.stringify(content);
    fs.writeFileSync(path.join(dir, path.basename(name)), text);
  }
  console.log(`restored ${Object.keys(files).length} files from KEYS_BUNDLE`);
}

const port = process.env.PORT ?? "5173";
const procs = [
  ["policy", ["--no-deprecation", "--import", "tsx", "services/policy/src/server.ts"], root],
  ["agent", ["--no-deprecation", "--import", "tsx", "services/agent/src/server.ts"], root],
  ["courier", ["--no-deprecation", "--import", "tsx", "services/courier/src/server.ts"], root],
  ["web", [path.join(root, "node_modules", "vite", "bin", "vite.js"), "--host", "0.0.0.0", "--port", port, "--strictPort"], path.join(root, "apps", "web")],
];

const children = procs.map(([name, args, cwd]) => {
  const child = spawn(process.execPath, args, { cwd, stdio: "inherit", env: process.env });
  child.on("exit", (code) => {
    console.error(`${name} exited with ${code}; stopping`);
    for (const c of children) c.kill();
    process.exit(code ?? 1);
  });
  return child;
});

for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => children.forEach((c) => c.kill()));
