import { windowsHost } from "@/lib/desktop-host";
import { privateEntry } from "./desktop-files";
import { randomBytes } from "node:crypto";
import { mkdir, lstat, realpath, writeFile, unlink } from "node:fs/promises";
import { join } from "node:path";
import { MAX_TEX_PDF } from "@/lib/full-latex";
import { MAX_SELECTION_BYTES } from "@/lib/selection-export";
import { localMode } from "@/lib/local-mode";
import { check } from "./agent/common";

type Download = {name:string;bytes:Buffer};
const inactive = "Cannot prepare this file for the desktop.";

/** Both generated documents and chart images travel via one local, owner-only
 * handoff. The caller authenticates the request and supplies the resolved slug. */
export function stageDesktopDownload(file: Download, slug: string) {
  return stage(file, slug, false);
}

/** The complete-page renderer has a separate filename policy and size budget.
 * Agent-authored downloads can never set this flag via an attachment name. */
export function stagePageExport(file: Download, slug: string) {
  return stage(file, slug, true);
}

async function stage(file: Download, slug: string, page: boolean) {
  const typeset = file.name==="LaTeX.pdf"&&file.bytes.subarray(0,5).toString()==="%PDF-";
  check(file.bytes.byteLength > 0 && file.bytes.byteLength <= (page?MAX_SELECTION_BYTES:typeset?MAX_TEX_PDF:3*1024*1024) &&
    (!page || /\.(?:csv|md|pdf|json|html|zip)$/.test(file.name)) &&
    Buffer.byteLength(file.name) <= 180 && !file.name.startsWith(".") && !file.name.includes("..") &&
    !/[\\/:\p{Cc}\p{Cf}]/u.test(file.name), inactive);
  const data = process.env.LATENT_DATA_DIR;
  check(localMode() && data && (windowsHost() || process.getuid) && slug && !/[\r\n]/.test(slug), inactive);
  const folder = join(await realpath(data), "agent-attachments");
  if (!windowsHost()) await mkdir(folder, { recursive: true, mode: 0o700 });
  const info = await lstat(folder);
  check(info.isDirectory() && privateEntry(info) && (await realpath(folder)) === folder, inactive);
  const token = randomBytes(32).toString("hex");
  const name = join(folder, token + ".download");
  const tag = page ? "page-export-v1:" : "";
  const payload = Buffer.concat([Buffer.from(tag + encodeURIComponent(slug) + "\n" + file.name + "\n"), file.bytes]);
  try {
    await writeFile(name, payload, { flag: "wx", mode: 0o600, flush: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") await unlink(name).catch(() => {});
    throw error;
  }
  return { token };
}
