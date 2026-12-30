import { windowsHost } from "../lib/desktop-host";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import {
  access,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { promisify } from "node:util";
import type {
  TexInstallMode,
  TexSetupStatus,
  TexSetupAction,
  SetupError,
} from "../lib/latex-setup";
import {
  texCache,
  texEngine,
  TexError,
  texWindowsEnvironment,
  windowsTypeset,
} from "./latex-compiler";
import { fullMarker, installBundle } from "./latex-bundle";
import { samples } from "./latex-presets";

const exec = promisify(execFile);
type Update = (stage: string, percent: number) => void;
const fingerprint = (source: string) =>
  createHash("sha256").update(source).digest("hex").slice(0, 16);
const marker = "common-" + fingerprint(JSON.stringify(samples));

async function installed(file: string) {
  return readFile(join(texCache(), file), "utf8").then(
    (s) => s === "ok",
    () => false,
  );
}
export async function texInstalled() {
  const [engine, ready, full, bundle] = await Promise.all([
    texEngine().then(
      () => true,
      () => false,
    ),
    installed(marker),
    installed(fullMarker),
    access(join(texCache(), "bundles", "data")).then(
      () => true,
      () => false,
    ),
  ]);
  return { engine, ready: ready && bundle, full: full && bundle };
}

export async function prepareCommon(
  update: Update,
  signal: AbortSignal = new AbortController().signal,
  repair = false,
) {
  const engine = await texEngine();
  const cache = texCache();
  await mkdir(cache, { recursive: true, mode: 0o700 });
  const dir = await mkdtemp(join(tmpdir(), "latent-tex-setup-"));
  try {
    const inputs = Object.entries(samples);
    let n = 0;
    const options = {
      cwd: dir,
      windowsHide: true,
      timeout: 360_000,
      killSignal: "SIGKILL" as const,
      signal,
      maxBuffer: 1_048_576,
      env: {
        NODE_ENV: "production" as const,
        PATH: "/usr/bin:/bin",
        HOME: dir,
        LANG: "en_US.UTF-8",
        TMPDIR: dir,
        XDG_CONFIG_HOME: dir,
        TECTONIC_CACHE_DIR: cache,
        ...(windowsHost() ? texWindowsEnvironment(cache, dir) : {}),
      },
    };
    for (const [name, source] of inputs) {
      signal.throwIfAborted();
      update(name, Math.floor((100 * n) / inputs.length));
      const input = name + ".tex";
      const done = "sample-" + name + "-" + fingerprint(source);
      if (!repair && (await installed(done))) {
        n++;
        continue;
      }
      await writeFile(
        join(dir, input),
        windowsHost() ? windowsTypeset(source) : source,
        { mode: 0o600 },
      );
      const offline = ["-X", "compile", "--untrusted", "--only-cached", input];
      // Always try offline first. Only these fixed, versioned inputs may
      // cause network requests. Never retry a user's source online.
      try {
        await exec(engine, offline, options);
      } catch {
        signal.throwIfAborted();
        await exec(engine, ["-X", "compile", "--untrusted", input], options);
        await rm(join(dir, name + ".pdf"), { force: true });
        await exec(engine, offline, options);
      }
      await access(join(dir, name + ".pdf"));
      await writeFile(join(cache, done), "ok", { mode: 0o600 });
      n++;
    }
    await writeFile(join(cache, marker), "ok", { mode: 0o600 });
    update("ready", 100);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export async function prepareLatex(
  mode: TexInstallMode,
  update: Update,
  signal: AbortSignal,
  repair = false,
) {
  const status = await texInstalled();
  if (!status.engine) throw new TexError({ issue: "unavailable" });
  const common = mode === "common" || !status.ready;
  if (common)
    await prepareCommon(
      (stage, n) => update(stage, mode === "full" ? Math.floor(n / 10) : n),
      signal,
      repair,
    );
  if (mode === "full") {
    const base = common ? 10 : 0;
    update("bundle", base);
    await installBundle(
      texCache(),
      (n) => update("bundle", base + Math.floor((n * (100 - base)) / 100)),
      signal,
    );
    update("ready", 100);
  }
}

// The loopback server has one local cache. Changing panes or re-opening the
// settings window can reattach to a download without starting a second one.
type Task = {
  owner: string;
  controller: AbortController;
  progress?: TexSetupStatus["progress"];
  error?: SetupError;
  cancelled?: boolean;
};
const host = globalThis as typeof globalThis & { latentTexInstaller?: Task };
function failure(error: unknown): SetupError {
  if (error instanceof TexError) return "engine";
  if (error instanceof Error) {
    if ("code" in error && error.code === "ENOSPC") return "disk";
    if (
      error.message === "disk" ||
      error.message === "download" ||
      error.message === "version"
    )
      return error.message;
  }
  return "setup";
}
export async function manageLatex(
  owner: string,
  action: TexSetupAction,
): Promise<TexSetupStatus> {
  let task = host.latentTexInstaller;
  if (action === "cancel" && task?.owner === owner && task.progress)
    task.controller.abort();
  if ((action === "common" || action === "full") && !task?.progress) {
    const next: Task = {
      owner,
      controller: new AbortController(),
      progress: { mode: action, stage: "start", percent: 0 },
    };
    task = host.latentTexInstaller = next;
    void prepareLatex(
      action,
      (stage, percent) => {
        next.progress = { mode: action, stage, percent };
      },
      next.controller.signal,
      action === "common",
    )
      .catch((error) => {
        if (next.controller.signal.aborted) next.cancelled = true;
        else next.error = failure(error);
      })
      .finally(() => {
        next.progress = undefined;
      });
  }
  const status = await texInstalled();
  if (!task) return status;
  return {
    ...status,
    progress: task.progress,
    ...(task.owner === owner
      ? { error: task.error, cancelled: task.cancelled }
      : {}),
  };
}
