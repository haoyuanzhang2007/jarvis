// Only for the hot desktop server. Avoid traversing thousands of chart,
// syntax highlighting and icon modules on every cold Turbopack compilation.
// The standalone app keeps webpack's normal, split, production modules.
const { createHash } = require("node:crypto");
const { mkdirSync, readFileSync, renameSync, writeFileSync, existsSync } = require("node:fs");
const { join } = require("node:path");

// PDF.js probes the location of two optional decoders with new URL(".", base).
// A directory is not a bundled asset. Turbopack otherwise emits a resolution
// warning and Next spends time formatting the whole minified line on *every*
// document request. Keep the exact runtime URL constructor and both probes.
function preparePdfSource(source) {
  return source.replace(/\bnew URL(?=\(\s*(["'`])\.\1\s*,)/g, "new globalThis.URL");
}

function prepareVisualDev(root) {
  const { version, buildSync } = require("esbuild");
  const entry = "src/components/visuals/openui-library.ts";
  const folder = join(root,"build");
  const manifest = join(folder, "desktop-vendors.txt");
  const aliases = {
    "@/components/visuals/openui-library": "./build/openui-dev.cjs",
    mermaid: "./build/mermaid-dev.mjs",
    "unpdf/pdfjs": "./build/pdfjs-dev.mjs",
  };

  const fingerprint = createHash("sha256").update(version)
    .update(readFileSync(join(root,"package-lock.json")))
    .update(readFileSync(join(root,entry)))
    .update(readFileSync(join(root,"scripts/visuals/prepare-dev.cjs")))
    .digest("hex");
  if (existsSync(manifest) && readFileSync(manifest,"utf8") === fingerprint &&
      Object.values(aliases).every(path => existsSync(join(root,path)))) return aliases;

  mkdirSync(folder, { recursive:true });
  function store(path, data) {
    const tmp = path + "." + process.pid + ".tmp";
    writeFileSync(tmp, data);
    renameSync(tmp, path);
  }
  const options = {
    absWorkingDir:root, bundle:true, treeShaking:true, minify:true, write:false,
    target:"es2022", platform:"browser", legalComments:"inline",
    // Match the shipped dependencies. In development react-lang otherwise
    // adds a remote devtools widget via a variable import. Keep it outside
    // this local-only bundle. Jarvis and its shared React still use HMR.
    define:{ "process.env.NODE_ENV": '"production"' },
  };
  const charts = buildSync({
    ...options, entryPoints:[entry], format:"cjs",
    // Use exactly the app's React instance and shared CSS pipeline.
    external:["react","react-dom","@openuidev/lang-core","zod","*.css"],
  });
  const diagrams = buildSync({
    ...options, format:"esm",
    stdin:{contents:'export {default} from "mermaid";',resolveDir:root},
  });
  store(join(folder,"openui-dev.cjs"), charts.outputFiles[0].contents);
  store(join(folder,"mermaid-dev.mjs"), diagrams.outputFiles[0].contents);
  const pdf = readFileSync(require.resolve("unpdf/pdfjs", { paths: [root] }), "utf8");
  store(join(folder, "pdfjs-dev.mjs"), preparePdfSource(pdf));
  store(manifest, fingerprint);
  return aliases;
}

module.exports = { prepareVisualDev, preparePdfSource };
