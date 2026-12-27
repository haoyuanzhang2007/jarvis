import { describe, expect, it } from "vitest";

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { nodeSidecarPath, sharpPlatformTag, shouldKeepSharpPackage } from "./prepare.mjs";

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
