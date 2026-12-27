#!/usr/bin/env node
/** Render the same paths used by the live assistant, even on headless builds. */
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import sharp from "sharp";
import { JarvisLaunch } from "../../src/components/brand/jarvis-launch.tsx";
import { JarvisMark } from "../../src/components/brand/jarvis-mark.tsx";
import { PROJECT_NAME } from "../../src/lib/project-info.ts";

const root = fileURLToPath(new URL("../../", import.meta.url));
const icons = join(root, "src-tauri", "icons");
const source = join(root, "assets", "icon.png");

function svg(variant, small = false) {
  const markup = renderToStaticMarkup(createElement(JarvisMark, { variant, small }));
  return markup
    .replace(' aria-hidden="true" focusable="false"', "")
    .replace(' data-jarvis="idle"', "")
    .replace("><", `><title>${PROJECT_NAME}</title><`) + "\n";
}

async function png(variant, size, path) {
  const art = Buffer.from(svg(variant, size <= 48));
  await sharp(art, { density: 144 }).resize(size, size).ensureAlpha().png().toFile(path);
}

mkdirSync(icons, { recursive: true });
mkdirSync(join(root, "assets"), { recursive: true });
writeFileSync(join(root, "src", "app", "icon.svg"), svg("tile", true));
writeFileSync(join(root, "src-tauri", "dist", "jarvis.svg"), svg("tile"));
const launchFile = join(root, "src-tauri", "dist", "index.html");
const launch = renderToStaticMarkup(createElement(JarvisLaunch, { shell: true }));
writeFileSync(launchFile, readFileSync(launchFile, "utf8").replace(
  /<!-- desktop:icons -->[\s\S]*?<!-- \/desktop:icons -->/,
  "<!-- desktop:icons -->\n      " + launch + "\n      <!-- /desktop:icons -->",
));
mkdirSync(join(root, "video", "public"), { recursive: true });
writeFileSync(join(root, "video", "public", "jarvis.svg"), svg("tile"));
await png("app", 1024, source);

// Tauri also emits mobile directories. Keep only our desktop deliverables.
const temp = mkdtempSync(join(tmpdir(), "jarvis-icons-"));
try {
  const args = ["icon", source, "--output", temp];
  const options = { cwd: root, stdio: "inherit" };
  let result = spawnSync("cargo", ["tauri", "--version"], { cwd: root });
  result = result.status === 0
    ? spawnSync("cargo", ["tauri", ...args], options)
    : spawnSync("tauri", args, options);
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error("Tauri icon generation failed");
  for (const file of readdirSync(temp, { withFileTypes: true })) {
    if (file.isFile() && /\.(png|ico|icns)$/.test(file.name)) {
      copyFileSync(join(temp, file.name), join(icons, file.name));
    }
  }
  await png("tile", 32, join(icons, "32x32.png"));
  await png("tray", 36, join(icons, "tray.png"));
} finally {
  rmSync(temp, { recursive: true, force: true });
}
