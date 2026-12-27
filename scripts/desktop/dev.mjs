// macOS desktop development supervisor. Never read the release database URL.
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
process.chdir(root);
process.umask(0o077);
const action = process.argv[2] || "start";
if (process.platform !== "darwin") {
  if (action !== "start") throw new Error("Only the macOS launcher supports stop/status");
  process.exit(spawnSync("cargo", ["tauri", "dev"], { stdio: "inherit" }).status ?? 1);
}

const tools = resolve(root, "../.preview");
const toolchain = join(tools, "toolchain");
const state = existsSync(join(toolchain, "env"))
  ? join(tools, "latent-dev")
  : join(homedir(), "Library/Application Support/app.latent.desktop.dev/launcher");
const data = join(state, "data");
const pg = join(state, "pg");
const pidFile = join(state, "supervisor.pid");
const config = "src-tauri/tauri.dev.conf.json";
const url = new URL(JSON.parse(readFileSync(config, "utf8")).build.devUrl);
if (url.hostname !== "127.0.0.1" || url.protocol !== "http:" || !url.port) {
  throw new Error("Jarvis Dev requires an explicit loopback address and port");
}
const pgPort = 55485;
const logs = join(state, "logs");
mkdirSync(logs, { recursive: true });
mkdirSync(data, { recursive: true });

const env = { ...process.env, LATENT_DATA_DIR: data, NEXT_TELEMETRY_DISABLED: "1" };
if (existsSync(join(toolchain, "env"))) {
  env.CARGO_HOME = join(toolchain, "cargo");
  env.RUSTUP_HOME = join(toolchain, "rustup");
  env.CARGO_BUILD_JOBS = "5";
  env.PATH = [join(tools, "bin"), join(toolchain, "node_modules/.bin"),
    join(env.CARGO_HOME, "bin"), join(tools, "Postgres.app/Contents/Versions/18/bin"), env.PATH].join(":");
}
for (const key of ["NODE_ENV", "DATABASE_URL", "AUTH_SECRET", "LATENT_SHELL_TOKEN",
  "LATENT_STANDALONE", "LATENT_DATABASE_URL", "LATENT_RUNTIME", "LATENT_LOCAL"]) delete env[key];

function run(program, args, options = {}) {
  const result = spawnSync(program, args, { env, stdio: "inherit", ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(program + " exited " + result.status);
}
function supervisor() {
  if (!existsSync(pidFile)) return null;
  const pid = Number(readFileSync(pidFile, "utf8"));
  if (!Number.isSafeInteger(pid) || pid < 2) return null;
  const cmd = spawnSync("/bin/ps", ["-p", String(pid), "-o", "command="], { encoding: "utf8" }).stdout;
  if (!cmd?.includes("scripts/desktop/dev.mjs")) return null;
  const here = spawnSync("/usr/sbin/lsof", ["-a", "-p", String(pid), "-d", "cwd", "-Fn"],
    { encoding: "utf8" }).stdout;
  return here?.split("\n").includes("n" + root) ? pid : null;
}
function pgRunning() {
  return spawnSync("pg_ctl", ["-D", pg, "status"], { env, stdio: "ignore" }).status === 0;
}
async function freePort(port) {
  const server = createServer();
  await new Promise((ok, fail) => {
    server.once("error", () => fail(new Error("127.0.0.1:" + port + " 已被占用，未接管已有服务。")));
    server.listen(Number(port), "127.0.0.1", () => server.close(ok));
  });
}
function secret(name) {
  const file = join(state, name);
  if (!existsSync(file)) writeFileSync(file, randomBytes(32).toString("hex"), { flag: "wx" });
  return readFileSync(file, "utf8").trim();
}
function database() {
  const password = secret("pg.pass");
  if (!existsSync(join(pg, "PG_VERSION"))) {
    run("initdb", ["-D", pg, "-U", "latent_dev", "--encoding=UTF8", "--locale=C",
      "--auth=scram-sha-256", "--pwfile=" + join(state, "pg.pass")]);
  }
  if (!pgRunning()) {
    run("pg_ctl", ["-D", pg, "-l", join(logs, "postgres.log"), "-w", "-o",
      "-h 127.0.0.1 -p " + pgPort, "start"]);
  }
  const pgEnv = { ...env, PGHOST: "127.0.0.1", PGPORT: String(pgPort),
    PGUSER: "latent_dev", PGPASSWORD: password, PGDATABASE: "postgres" };
  const check = spawnSync("psql", ["-XAtc", "SELECT 1 FROM pg_database WHERE datname='latent_dev'"],
    { env: pgEnv, encoding: "utf8" });
  if (check.status !== 0) throw new Error("无法连接开发数据库，请检查 " + logs);
  if (!check.stdout.trim()) run("createdb", ["latent_dev"], { env: pgEnv });
  const web = {
    ...env, NODE_ENV: "development", LATENT_HOT: "1", LATENT_RUNTIME: "desktop", LATENT_LOCAL: "1",
    DATABASE_URL: "postgresql://latent_dev:" + password + "@127.0.0.1:" + pgPort + "/latent_dev",
    AUTH_SECRET: secret("auth.secret"), APP_URL: url.origin, APP_ORIGINS: url.origin,
    STORAGE_DIR: join(data, "uploads"), BACKUP_DIR: join(data, "backups"),
    SESSION_STORE_PATH: join(data, "sessions.json"),
  };
  run("node_modules/.bin/prisma", ["migrate", "deploy"], { env: web });
  return web;
}

const children = [];
let stopping = false;
function launch(program, args, name, variables) {
  const log = openSync(join(logs, name + ".log"), "a");
  const child = spawn(program, args, { env: variables, detached: true, stdio: ["ignore", log, log] });
  children.push(child);
  child.once("error", (e) => { console.error(e.message); process.exitCode = 1; stopping = true; });
  child.once("exit", (code, signal) => {
    if (!stopping && (code !== 0 || name === "next")) {
      console.error(name + " 已退出 (" + (signal ?? code) + ")，请检查 " + join(logs, name + ".log"));
      process.exitCode = 1;
    }
    stopping = true;
  });
}
function signalGroup(child, signal) {
  if (!child.pid) return false;
  try { process.kill(-child.pid, signal); return true; }
  catch (error) { if (error.code !== "ESRCH") throw error; return false; }
}
async function shutdown() {
  stopping = true;
  for (const child of children.reverse()) {
    if (!signalGroup(child, "SIGTERM")) continue;
    for (let i = 0; i < 50 && signalGroup(child, 0); i++) await delay(100);
    if (signalGroup(child, 0)) signalGroup(child, "SIGKILL");
  }
  if (pgRunning()) run("pg_ctl", ["-D", pg, "-m", "fast", "-w", "stop"]);
}
async function healthy() {
  try {
    const res = await fetch(new URL("/api/health", url), { signal: AbortSignal.timeout(1500) });
    return res.ok && (await res.json()).db === "up";
  } catch { return false; }
}
async function main() {
  const pid = supervisor();
  if (action === "status") {
    console.log("Jarvis Dev", pid ? "PID " + pid : "未运行",
      "· Next.js", pid && await healthy() ? "就绪" : "未就绪", "· PostgreSQL", pgRunning() ? "运行中" : "未运行");
    console.log(url.origin, logs);
    return;
  }
  if (action === "stop") {
    if (!pid) return console.log("Jarvis Dev 未运行。");
    process.kill(pid, "SIGTERM");
    for (let i = 0; i < 150 && existsSync(pidFile); i++) await delay(150);
    if (existsSync(pidFile)) throw new Error("停止超时，请查看 " + logs);
    return console.log("已停止 Jarvis Dev。");
  }
  if (action !== "start") throw new Error("Usage: dev.mjs [start|status|stop]");
  if (pid) return console.log("Jarvis Dev 正在运行，PID " + pid);
  if (Number(process.versions.node.split(".")[0]) < 24) throw new Error("请使用 Node 24+");
  await freePort(url.port);
  if (!pgRunning()) await freePort(pgPort);
  if (existsSync(pidFile)) {
    const prior = Number(readFileSync(pidFile, "utf8"));
    if (Number.isSafeInteger(prior) && prior > 1 &&
        spawnSync("/bin/ps", ["-p", String(prior)], { stdio: "ignore" }).status === 0) {
      throw new Error("已有启动器记录，当前进程身份不符，保留原记录。");
    }
    rmSync(pidFile);
  }
  writeFileSync(pidFile, String(process.pid), { flag: "wx" });
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, () => { stopping = true; });
  try {
    console.log("Jarvis Dev · " + url.origin + "\n日志 " + logs);
    if (!existsSync("src-tauri/icons/icon.icns") || !existsSync("src-tauri/icons/tray.png")) {
      run("npm", ["run", "desktop:icons"]);
    }
    const web = database();
    launch(process.execPath, ["node_modules/next/dist/bin/next", "dev", "--turbopack",
      "-H", url.hostname, "-p", url.port], "next", web);
    const deadline = Date.now() + 120000;
    while (!stopping && !(await healthy())) {
      if (Date.now() > deadline) throw new Error("Next.js 启动超时，请检查 " + logs);
      await delay(400);
    }
    if (stopping) return;
    // Compile the hot launch assets while Tauri builds. Warm only the route
    // modules for Home, using a slug no real workspace can own. Never wait
    // for these optional requests to display the native window.
    void (async () => {
      for (const path of ["/api/desktop/launch/index.html", "/", "/w/~"]) {
        if (stopping) return;
        try {
          await fetch(new URL(path, url), {
            method: "HEAD", redirect: "manual", signal: AbortSignal.timeout(45_000),
          });
        } catch {
          // A normal webview request will retry when the server is ready.
        }
      }
    })();
    console.log("开发服务已就绪，正在打开独立窗口。保持终端运行，按 Ctrl+C 停止。");
    const native = {
      ...env,
      PATH: join(root, "scripts/desktop") + ":" + env.PATH,
      CARGO_TARGET_AARCH64_APPLE_DARWIN_RUNNER: "run-jarvis-dev",
      CARGO_TARGET_X86_64_APPLE_DARWIN_RUNNER: "run-jarvis-dev",
    };
    launch("tauri", ["dev", "--config", config], "tauri", native);
    while (!stopping) await delay(250);
  } finally {
    try { await shutdown(); } finally { rmSync(pidFile, { force: true }); }
  }
}
main().catch((error) => { console.error(error.message); process.exitCode = 1; });
