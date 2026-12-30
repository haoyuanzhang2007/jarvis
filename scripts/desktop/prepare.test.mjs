import { describe, expect, it } from "vitest";

import { tmpdir } from "node:os";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { relocateBuildPaths, pruneTracedResources, nodeSidecarPath, sharpPlatformTag, shouldKeepSharpPackage } from "./prepare.mjs";

describe("desktop Node runtime packaging", () => {
  it("packages Node as a separate background-only macOS helper", () => {
    const read = (file) => readFileSync(resolve("src-tauri", file), "utf8");
    const { bundle } = JSON.parse(read("tauri.macos.conf.json"));
    // externalBin would put Node next to the foreground executable.
    expect(bundle.externalBin).toEqual([]);
    const helper = "Helpers/Jarvis Helper.app/Contents";
    const files = bundle.macOS.files;
    const plist = read(files[helper + "/Info.plist"]);
    expect(plist).toMatch(/<key>LSBackgroundOnly<\/key>\s*<true\s*\/>/);
    expect(plist).toMatch(/<key>CFBundleExecutable<\/key>\s*<string>jarvis-node<\/string>/);
    const runtime = resolve("src-tauri", files[helper + "/MacOS/jarvis-node"]);
    for (const arch of ["aarch64", "x86_64"]) {
      expect(nodeSidecarPath(arch + "-apple-darwin")).toBe(runtime);
    }
  });

  it("retains Tauri's target suffix on Windows and Linux", () => {
    expect(nodeSidecarPath("x86_64-pc-windows-msvc")).toMatch(/jarvis-node-x86_64-pc-windows-msvc\.exe$/);
    expect(nodeSidecarPath("aarch64-unknown-linux-gnu")).toMatch(/jarvis-node-aarch64-unknown-linux-gnu$/);
  });
});

describe("desktop payload sharp pruning", () => {
  it("names the platform variant sharp can load", () => {
    expect(sharpPlatformTag("linux", "x64", false)).toBe("linux-x64");
    expect(sharpPlatformTag("linux", "arm64", false)).toBe("linux-arm64");
    expect(sharpPlatformTag("linux", "x64", true)).toBe("linuxmusl-x64");
    expect(sharpPlatformTag("darwin", "arm64", false)).toBe("darwin-arm64");
    expect(sharpPlatformTag("darwin", "x64", false)).toBe("darwin-x64");
    expect(sharpPlatformTag("win32", "x64", false)).toBe("win32-x64");
  });

  it("keeps the matching package and its libvips, and prunes every other platform", () => {
    expect(shouldKeepSharpPackage("sharp-linux-x64", "linux-x64")).toBe(true);
    expect(shouldKeepSharpPackage("sharp-libvips-linux-x64", "linux-x64")).toBe(true);
    expect(shouldKeepSharpPackage("colour", "linux-x64")).toBe(true);

    expect(shouldKeepSharpPackage("sharp-linuxmusl-x64", "linux-x64")).toBe(false);
    expect(shouldKeepSharpPackage("sharp-libvips-linuxmusl-x64", "linux-x64")).toBe(false);
    expect(shouldKeepSharpPackage("sharp-darwin-arm64", "linux-x64")).toBe(false);
    expect(shouldKeepSharpPackage("sharp-win32-x64", "linux-x64")).toBe(false);
    expect(shouldKeepSharpPackage("sharp-wasm32", "linux-x64")).toBe(false);
  });
});

it("keeps launch assets without copying earlier desktop builds into the next package", () => {
  const root = mkdtempSync(resolve(tmpdir(), "jarvis-package-"));
  try {
    for (const name of ["src-tauri/server/src-tauri/native","src-tauri/dist","src-tauri/native","windows/obj","ios/build","node_modules"]) {
      mkdirSync(resolve(root,name), { recursive: true });
    }
    pruneTracedResources(root);
    expect(readdirSync(root).sort()).toEqual(["node_modules","src-tauri"]);
    expect(readdirSync(resolve(root,"src-tauri"))).toEqual(["dist"]);
    expect(existsSync(resolve(root,"src-tauri/dist"))).toBe(true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

describe("portable desktop module references", () => {
  it("keeps the server component and client IDs in sync for macOS paths including spaces", () => {
    const input = '["/Users/test/Build Space/app","file:///Users/test/Build%20Space/node_modules/lib"]';
    const result = relocateBuildPaths(input, "/Users/test/Build Space");
    expect(JSON.parse(result)).toEqual(["/jarvis/app", "file:///jarvis/node_modules/lib"]);
  });

  it("preserves a drive letter in file URLs and handles both Windows separator forms", () => {
    const input = JSON.stringify([
      "D:\\Users\\Test\\Jarvis Dev\\src", "D:/Users/Test/Jarvis Dev/src",
      "file:///D:/Users/Test/Jarvis%20Dev/node_modules/lib", "https://example.invalid/static/logo.png",
    ]);
    const result = relocateBuildPaths(input, "D:\\Users\\Test\\Jarvis Dev");
    expect(JSON.parse(result)).toEqual([
      "C:/jarvis\\src", "C:/jarvis/src",
      "file:///C:/jarvis/node_modules/lib", "https://example.invalid/static/logo.png",
    ]);
  });
});
