// Build to stdout so no source tree, local configuration, or node_modules
// needs to be copied to the host. Run in the Latent repository.
import { isBuiltin } from "node:module";
import { build } from "esbuild";
const bundle = await build({
  entryPoints: ["scripts/cloud-agent/worker.ts"], platform: "node",
  format: "cjs", target: "node24", minify: true, bundle: true, write: false,
  metafile: true,
  // readBodyBytes is shared with a Next route helper. Tree-shake the unused
  // NextResponse branch and reject any remaining dependency outside Node.
  plugins: [{ name: "standalone", setup(b) {
    b.onResolve({ filter: /^next\/server$/ }, ({ path }) => ({ path, external: true, sideEffects: false }));
  } }],
});
if (Object.values(bundle.metafile.outputs).some(o => o.imports.some(i => !isBuiltin(i.path))))
  throw new Error("Worker must be self-contained");
const files = Object.keys(bundle.metafile.inputs);
if (files.some(f => /(?:^|\/)(?:\.env|\.preview|prisma|@prisma|next\/dist\/server\/app-render)|src\/lib\/(?:auth|db)\.ts/.test(f)))
  throw new Error("Unexpected dependency in cloud worker");
process.stdout.write(bundle.outputFiles[0].contents);
