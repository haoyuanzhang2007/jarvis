import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { localRequest } from "@/lib/local-mode";

// The hot Tauri webview uses devUrl, not frontendDist. Serve just the same
// four local files, before the first Next workspace route has compiled.
const assets = new Map([
  ["index.html", "text/html"], ["index.js", "text/javascript"],
  ["index.css", "text/css"], ["launch.css", "text/css"],
]);

export async function GET(request: Request, context: { params: Promise<{ file: string }> }) {
  if (process.env.NODE_ENV !== "development" || process.env.LATENT_HOT !== "1" ||
      process.env.LATENT_LOCAL !== "1" || !localRequest(request.headers)) {
    return new Response(null, { status: 404 });
  }
  const { file } = await context.params;
  const mime = assets.get(file);
  if (!mime) return new Response(null, { status: 404 });
  const body = await readFile(join(process.cwd(), "src-tauri", "dist", file), "utf8");
  return new Response(body, { headers: {
    "Content-Type": mime + "; charset=utf-8", "Cache-Control": "no-store",
    "Cross-Origin-Resource-Policy": "same-origin", "X-Content-Type-Options": "nosniff",
  } });
}
