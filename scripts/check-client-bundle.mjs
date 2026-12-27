#!/usr/bin/env node
/**
 * Client-bundle guard: no client component may (transitively) import a Node
 * built-in.
 *
 * Why this exists, and why a type-check does not cover it:
 * `tsc` is happy with `import { randomInt } from "node:crypto"`, and Turbopack
 * (dev) happily bundles it. **webpack in a production build does not**: it fails
 * with `UnhandledSchemeError: Reading from "node:crypto" is not handled by
 * plugins`. The result was a repo where every page worked in `next dev`, all
 * 11k+ tests passed, and `next build` — for the site version *and* the desktop
 * payload — failed. Only a real build caught it; this script catches it in a
 * second, in CI, with a file and a line.
 *
 * Rules modelled:
 *  · `"use client"` marks the entry points.
 *  · `"use server"` modules are skipped: importing one from a client component is
 *    exactly how Next intends server code to be reached (it becomes a reference).
 *  · follow runtime imports, exports and literal import()/require() calls
 *    within the project. Type-only edges disappear when TypeScript compiles.
 *
 * Usage:
 *   node scripts/check-client-bundle.mjs          # report + exit code
 */
import { isBuiltin } from "node:module";
import { clientDependencies } from "./client-dependencies.mjs";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, normalize, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SRC = join(ROOT, "src");

const walk = (dir, out = []) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) out.push(full);
  }
  return out;
};

const isFile = (path) => {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
};

/** Resolve a static import specifier to a file on disk, or null. */
const resolveSpecifier = (fromFile, specifier) => {
  let base;
  if (specifier.startsWith("@/")) base = join(SRC, specifier.slice(2));
  else if (specifier.startsWith(".")) base = normalize(join(dirname(fromFile), specifier));
  else return null;
  for (const suffix of [".ts", ".tsx", "/index.ts", "/index.tsx", ""]) {
    const candidate = base + suffix;
    if (isFile(candidate)) return candidate;
  }
  return null;
};

// Parse and resolve each module once, even for dependencies shared by
// hundreds of components. Do not retain the TypeScript trees.
const files = walk(SRC);
const modules = new Map(files.map((file) => [file, clientDependencies(file, readFileSync(file, "utf8"))]));
const rel = (file) => relative(ROOT, file).replace(/\\/g, "/");
const edges = new Map();
for (const [file, { imports }] of modules) {
  const builtins = [];
  const dependencies = [];
  for (const specifier of imports) {
    if (specifier.startsWith("node:") || isBuiltin(specifier)) {
      builtins.push(specifier);
      continue;
    }
    const target = resolveSpecifier(file, specifier);
    if (target && modules.has(target) && !modules.get(target).server) dependencies.push(target);
  }
  edges.set(file, { builtins, dependencies });
}

const leaks = [];
for (const [entry, module] of modules) {
  if (!module.client) continue;
  const visited = new Set();
  const queue = [{ file: entry, path: [] }];
  while (queue.length > 0) {
    const { file, path } = queue.pop();
    if (visited.has(file)) continue;
    visited.add(file);
    const { builtins, dependencies } = edges.get(file);
    if (builtins.length) leaks.push({ entry, chain: [...path, builtins.join(", ")] });
    for (const target of dependencies) {
      if (!visited.has(target)) queue.push({ file: target, path: [...path, rel(target)] });
    }
  }
}

console.log(`Client-bundle guard — ${files.length} modules scanned\n`);

if (leaks.length === 0) {
  console.log("  ok    no client component reaches a Node built-in");
  console.log("\n0 leak(s).");
  process.exit(0);
}

console.log("  FAIL  client components that pull a Node built-in into the browser bundle");
for (const leak of leaks) {
  console.log(`\n    ${rel(leak.entry)}`);
  for (const step of leak.chain) console.log(`      → ${step}`);
}
console.error(
  [
    "",
    `${leaks.length} leak(s).`,
    "",
    "Webpack rejects the `node:` scheme in a production build, so this fails",
    "`next build` (site version and desktop payload alike) even though dev and",
    "`tsc` are happy.",
    "",
    "Fix, in order of preference:",
    "  1. use a web-standard API (`globalThis.crypto`, `TextEncoder`, …) — see",
    "     `src/lib/random.ts` for the pattern;",
    "  2. make the consumer a server component or a `\"use server\"` action;",
    "  3. `import type` only, if you genuinely need just the types.",
  ].join("\n"),
);
process.exit(1);
