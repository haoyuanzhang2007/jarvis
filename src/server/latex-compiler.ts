import { windowsHost } from "../lib/desktop-host";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import {
  access,
  lstat,
  mkdtemp,
  open,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { dirname, join, isAbsolute } from "node:path";
import {
  checkTexSource,
  MAX_TEX_PDF,
  texDocument,
  type TexIssue,
  type TexKind,
} from "../lib/full-latex";

export class TexError extends Error {
  constructor(public readonly problem: TexIssue) {
    super(problem.issue);
  }
}

// TeX is a programming language. An allow/deny list of commands cannot
// isolate it. Always apply the OS policy, including to indirect macro calls
// and to xdvipdfmx. No unsandboxed fallback on unsupported machines.
const profile = `(version 1)
(deny default)
(import "system.sb")
(allow process-exec (literal (param "ENGINE")))
(allow file-read* (literal (param "ENGINE")) (subpath (param "CACHE"))
  (subpath "/Library/Fonts") (literal "/dev/null") (literal "/dev/urandom"))
(allow file-read* (subpath (param "JOB")))
(allow file-write* (literal (param "OUTPUT")))
(allow file-read-metadata (literal "/") (literal "/private") (literal "/private/tmp"))
(allow mach-lookup (global-name "com.apple.FontObjectsServer") (global-name "com.apple.fonts"))
(allow sysctl-read)
(deny network*)`;

export function texCache() {
  if (windowsHost())
    return join(
      process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local"),
      "app.latent.typesetting",
      "tectonic",
    );
  return (
    process.env.LATENT_TEX_CACHE ||
    join(homedir(), "Library", "Caches", "app.latent.typesetting", "tectonic")
  );
}

export function windowsTypeset(source: string) {
  return source.replace(
    /(\\setCJK(?:main|sans)font\{)PingFang SC\}/g,
    "$1Microsoft YaHei}",
  );
}

export function texWindowsEnvironment(cache: string, job: string) {
  return {
    SystemRoot: process.env.SystemRoot,
    WINDIR: process.env.WINDIR,
    PATH: join(process.env.SystemRoot || "C:\\Windows", "System32"),
    TEMP: job,
    TMP: job,
    HOME: job,
    USERPROFILE: job,
    LOCALAPPDATA: process.env.LOCALAPPDATA,
    APPDATA: job,
    TECTONIC_CACHE_DIR: cache,
    LANG: "en_US.UTF-8",
  };
}

export async function texEngine() {
  if (windowsHost()) {
    const native = join(dirname(process.execPath), "native");
    const exe = join(native, "tectonic.exe");
    try {
      for (const file of [exe, join(native, "Jarvis.Native.exe")]) {
        if (!(await lstat(file)).isFile()) throw Error();
      }
      return exe;
    } catch {
      throw new TexError({ issue: "unavailable" });
    }
  }
  if (process.platform !== "darwin")
    throw new TexError({ issue: "unavailable" });
  const candidates = process.env.LATENT_TECTONIC
    ? [process.env.LATENT_TECTONIC]
    : [
        "/opt/homebrew/bin/tectonic",
        "/usr/local/bin/tectonic",
        join(homedir(), ".local", "bin", "tectonic"),
        join(homedir(), ".cargo", "bin", "tectonic"),
        // The local Codex distribution also includes a self-contained executable.
        join(
          homedir(),
          ".cache",
          "codex-runtimes",
          "codex-primary-runtime",
          "dependencies",
          "native",
          "tectonic",
          "tectonic",
        ),
      ];
  for (const item of candidates) {
    if (!isAbsolute(item)) continue;
    try {
      const path = await realpath(item);
      await access(path, constants.X_OK);
      const file = await open(path, "r");
      try {
        // Only the native binary, never a user's shell wrapper.
        const magic = Buffer.alloc(4);
        await file.read(magic, 0, 4, 0);
        if (
          ["cffaedfe", "cafebabe", "cafebabf", "feedfacf"].includes(
            magic.toString("hex"),
          )
        )
          return path;
      } finally {
        await file.close();
      }
    } catch {
      /* try another installed engine */
    }
  }
  throw new TexError({ issue: "unavailable" });
}

export function texDiagnostic(log: string, offset: number): TexIssue {
  const missing = log.match(
    /(?:File |file )['`‘"]?([\w.+-]{1,100}\.(?:cls|sty|tex|def|cfg|clo|tfm|ldf|otf|pfb|fd|map|bbx|cbx|code\.tex))['’"]? (?:not found|could not be opened)/i,
  );
  const missingFont = log.match(
    /(?:unable to generate PK font "|mapped to a physical font ")([\w.+-]{1,100}\.(?:pfb|tfm|otf|ttf))"/i,
  );
  if (missingFont) return { issue: "packages", detail: missingFont[1] };
  if (
    missing ||
    /not cached|cache miss|not available offline|not available in the cache|resource files.*missing|could not open.*bundle|unable to.*format file|no such file or directory/i.test(
      log,
    )
  )
    return { issue: "packages", ...(missing ? { detail: missing[1] } : {}) };
  const line =
    Number((log.match(/(?:job\.tex:|^l\.)(\d+)/m) ?? [])[1]) - offset;
  const summary = log
    .split("\n")
    .find((item) => /^! |^error: job\.tex:\d+:/.test(item));
  const detail = summary
    ?.replace(/^(?:!+\s*|error: job\.tex:\d+:\s*)/, "")
    .replace(/(?:\/[^/\s]+){2,}/g, "…")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 210);
  return {
    issue: "compile",
    ...(line > 0 ? { line } : {}),
    ...(detail ? { detail } : {}),
  };
}

export const TEX_TIMEOUT = 20_000;

// The complete document and references need XeTeX's normal rerun logic.
// A self-contained math/TikZ snippet needs only one pass.
export function singleTexPass(source: string, document: boolean) {
  return (
    !document &&
    !/\\(?:label|ref|pageref|eqref|autoref|cite\w*|usepackage|RequirePackage|bibliography|tableofcontents|listoffigures|listoftables|write|index|hypertarget)\b|remember\s+picture|\\begin\s*\{(?:longtable|tabularx)\}/.test(
      source,
    )
  );
}

async function run(source: string, kind: TexKind, stop: AbortSignal) {
  stop.throwIfAborted();
  const engine = await texEngine();
  const cache = await realpath(texCache()).catch(() => {
    throw new TexError({ issue: "packages" });
  });
  if (
    cache === "/" ||
    cache === homedir() ||
    !(await lstat(join(cache, "bundles")).then(
      (s) => s.isDirectory(),
      () => false,
    ))
  )
    throw new TexError({ issue: "packages" });
  const directory = await mkdtemp(join(tmpdir(), "latent-typeset-"));
  try {
    const job = await realpath(directory);
    const output = join(job, "job.pdf");
    const document = texDocument(source, kind);
    await writeFile(
      join(job, "job.tex"),
      windowsHost() ? windowsTypeset(document.source) : document.source,
      {
        mode: 0o600,
        flag: "wx",
      },
    );
    stop.throwIfAborted();
    await new Promise<void>((resolve, reject) => {
      // Static resource limits only. Source goes into the private file,
      // never the command, environment, arguments, app logs or a URL.
      const windows = windowsHost();
      const child = spawn(
        windows ? join(dirname(engine), "Jarvis.Native.exe") : "/bin/sh",
        windows
          ? [
              "typeset",
              singleTexPass(source, document.document) ? "single" : "normal",
            ]
          : [
              "-c",
              'ulimit -t 15 -f 32768 || exit 125; exec "$@"',
              "latent-typeset",
              "/usr/bin/sandbox-exec",
              "-D",
              "ENGINE=" + engine,
              "-D",
              "CACHE=" + cache,
              "-D",
              "JOB=" + job,
              "-D",
              "OUTPUT=" + output,
              "-p",
              profile,
              engine,
              "-X",
              "compile",
              "--untrusted",
              "--only-cached",
              ...(singleTexPass(source, document.document)
                ? ["--reruns", "0"]
                : []),
              "job.tex",
            ],
        {
          cwd: job,
          stdio: ["ignore", "pipe", "pipe"],
          shell: false,
          windowsHide: true,
          env: windows
            ? { NODE_ENV: "production", ...texWindowsEnvironment(cache, job) }
            : {
                NODE_ENV: "production",
                PATH: "/usr/bin:/bin",
                HOME: job,
                TMPDIR: job,
                LANG: "en_US.UTF-8",
                XDG_CONFIG_HOME: job,
                TECTONIC_CACHE_DIR: cache,
              },
        },
      );
      let log = "",
        expired = false;
      const collect = (chunk: Buffer) => {
        log = (log + chunk.toString("utf8")).slice(-24576);
      };
      child.stdout.on("data", collect);
      child.stderr.on("data", collect);
      const cancel = () => {
        child.kill("SIGKILL");
      };
      stop.addEventListener("abort", cancel, { once: true });
      const timer = setTimeout(() => {
        expired = true;
        child.kill("SIGKILL");
      }, TEX_TIMEOUT);
      child.once("error", () => {
        clearTimeout(timer);
        reject(new TexError({ issue: "unavailable" }));
      });
      child.once("close", (code, signal) => {
        clearTimeout(timer);
        stop.removeEventListener("abort", cancel);
        if (stop.aborted) reject(stop.reason);
        else if (expired || signal === "SIGXCPU" || (windows && code === 124))
          reject(new TexError({ issue: "timeout" }));
        else if (signal === "SIGXFSZ" || (windows && code === 123))
          reject(new TexError({ issue: "output" }));
        else if (code === 0) resolve();
        else if (code === 125 || /sandbox-exec:|^dyld\[/m.test(log))
          reject(new TexError({ issue: "unavailable" }));
        else reject(new TexError(texDiagnostic(log, document.offset)));
      });
    });
    const file = await lstat(output).catch(() => null);
    if (!file?.isFile() || file.size < 8 || file.size > MAX_TEX_PDF)
      throw new TexError({ issue: "output" });
    const pdf = await readFile(output);
    if (!pdf.subarray(0, 5).equals(Buffer.from("%PDF-")))
      throw new TexError({ issue: "output" });
    return pdf;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

// Bounded per-process cache of results only. No file is persisted with
// user content. Coalesce the same equation across editor and reading views.
const recent = new Map<string, { pdf: Buffer; expires: number }>();
type Job = {
  promise: Promise<Buffer>;
  controller: AbortController;
  readers: number;
};
const pending = new Map<string, Job>();
let running = 0;
const queue: Array<() => void> = [];
async function compile(
  key: string,
  source: string,
  kind: TexKind,
  stop: AbortSignal,
) {
  if (running >= 2) await new Promise<void>((resolve) => queue.push(resolve));
  else running++;
  try {
    const pdf = await run(source, kind, stop);
    stop.throwIfAborted();
    recent.set(key, { pdf, expires: Date.now() + 10 * 60_000 });
    let bytes = 0;
    for (const { pdf } of recent.values()) bytes += pdf.length;
    while (bytes > 32 * 1024 * 1024 || recent.size > 64) {
      const head = recent.entries().next().value;
      if (!head) break;
      recent.delete(head[0]);
      bytes -= head[1].pdf.length;
    }
    return pdf;
  } finally {
    if (pending.get(key)?.controller.signal === stop) pending.delete(key);
    const resume = queue.shift();
    if (resume) resume();
    else running--;
  }
}
/** A typing pause can be shorter than a Chinese document compilation. Stop
 * obsolete work when its last client leaves. Another view of the exact same
 * source keeps the shared compiler alive. */
function subscribe(job: Job, signal?: AbortSignal) {
  job.readers++;
  return new Promise<Buffer>((resolve, reject) => {
    let done = false;
    const release = () => {
      if (done) return;
      done = true;
      signal?.removeEventListener("abort", cancel);
      job.readers--;
    };
    const cancel = () => {
      release();
      if (!job.readers) job.controller.abort();
      reject(signal?.reason);
    };
    signal?.addEventListener("abort", cancel, { once: true });
    job.promise.then(
      (value) => {
        release();
        resolve(value);
      },
      (error) => {
        release();
        reject(error);
      },
    );
  });
}
export async function compileLatex(
  userId: string,
  source: string,
  kind: TexKind,
  signal?: AbortSignal,
) {
  signal?.throwIfAborted();
  const problem = checkTexSource(source);
  if (problem) throw new TexError({ issue: problem });
  const key = createHash("sha256")
    .update(JSON.stringify([userId, kind, source]))
    .digest("hex");
  for (const [id, entry] of recent)
    if (entry.expires <= Date.now()) recent.delete(id);
  const hit = recent.get(key);
  if (hit) return hit.pdf;
  const task = pending.get(key);
  if (task && !task.controller.signal.aborted) return subscribe(task, signal);
  if (queue.length >= 12) throw new TexError({ issue: "busy" });
  const controller = new AbortController();
  const job = {
    promise: compile(key, source, kind, controller.signal),
    controller,
    readers: 0,
  };
  pending.set(key, job);
  return subscribe(job, signal);
}
