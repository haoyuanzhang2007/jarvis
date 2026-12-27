// Compare metadata without installing dependencies or running the desktop app.
import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";

const read = (file) => readFileSync(new URL("../" + file, import.meta.url), "utf8");
const json = (file) => JSON.parse(read(file));
const { version } = json("package.json");
assert.match(version, /^\d+\.\d+\.\d+(?:-[\w.-]+)?$/);
const lock = json("package-lock.json");
const cargo = read("src-tauri/Cargo.lock").split('name = "jarvis-desktop"')[1];
for (const [source, actual] of Object.entries({
  "package-lock.json": lock.version,
  "package-lock.json root": lock.packages[""].version,
  "Tauri": json("src-tauri/tauri.conf.json").version,
  "Cargo.toml": read("src-tauri/Cargo.toml").match(/^version = "(.+)"$/m)?.[1],
  "Cargo.lock": cargo?.match(/^version = "(.+)"$/m)?.[1],
  "CITATION.cff": read("CITATION.cff").match(/^version: (.+)$/m)?.[1],
  "Server fallback": read("src/lib/app-version.ts").match(/\?\? "([^"]+)"/)?.[1],
})) assert.equal(actual, version, source + " must match package.json");
if (process.env.GITHUB_REF_TYPE === "tag") assert.equal(process.env.GITHUB_REF_NAME, "v" + version);
console.log("Jarvis v" + version + " release metadata agrees.");
