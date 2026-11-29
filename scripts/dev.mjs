// Dev launcher: runs migrations, then starts the API and the Vite web dev server.
// Complete development environment (M1). Run from project root: node scripts/dev.mjs
// API: http://127.0.0.1:${PORT:-3000}  Web: http://127.0.0.1:5173 (proxies /api to API)
import { spawn } from "node:child_process";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const procs = [];

function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd: root, stdio: "inherit", windowsHide: true, ...opts });
    child.on("error", reject);
    child.on("exit", (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`${[cmd, ...args].join(" ")} exited with code=${code} signal=${signal}`));
    });
  });
}

function start(name, cmd, args, opts = {}) {
  const child = spawn(cmd, args, { stdio: "inherit", windowsHide: true, ...opts });
  child.on("error", (e) => console.error(`[dev] ${name} spawn failed:`, e));
  child.on("exit", (code, signal) => console.log(`[dev] ${name} exited code=${code} signal=${signal}`));
  procs.push(child);
  return child;
}

function shutdown() {
  for (const p of procs) { try { p.kill("SIGTERM"); } catch {} }
}

async function main() {
  const envPort = process.env.PORT;
  const apiPort = envPort && envPort !== "0" ? envPort : "3000";
  console.log("[dev] root:", root);
  console.log("[dev] running migrations...");
  await run(process.execPath, [path.join(root, "scripts", "migrate.cjs")]);

  console.log(`[dev] starting API on http://127.0.0.1:${apiPort} ...`);
  start("api", process.execPath, ["--experimental-strip-types", path.join(root, "server", "src", "index.ts")], {
    cwd: root,
    env: { ...process.env, PORT: apiPort },
  });

  const viteBin = path.join(root, "node_modules", "vite", "bin", "vite.js");
  if (fs.existsSync(viteBin)) {
    console.log("[dev] starting web (Vite) on http://127.0.0.1:5173 ...");
    start("web", process.execPath, [viteBin, "--host", "127.0.0.1"], { cwd: path.join(root, "web"), env: { ...process.env } });
  } else {
    console.log("[dev] web dev server not started (vite not found). Run: npm.cmd install");
  }

  console.log("[dev] complete development environment running. Ctrl+C to stop.");
  for (const sig of ["SIGINT", "SIGTERM"]) {
    try { process.on(sig, () => { shutdown(); process.exit(0); }); } catch {}
  }
}

main().catch((e) => {
  console.error("[dev] failed:", e && e.stack ? e.stack : e);
  process.exit(1);
});
