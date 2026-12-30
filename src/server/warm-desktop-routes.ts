import { after } from "next/server";

let scheduled = false;

// Load only the document route code on the first packaged launch. The hot
// window must also compile the settings dialog (Next ignores router.prefetch
// in development). No warm-up includes a real workspace or page ID.
export function warmDesktopRoutes() {
  const hot = process.env.NODE_ENV === "development" && process.env.LATENT_HOT === "1" &&
    process.env.LATENT_LOCAL === "1";
  const bundled = process.env.NODE_ENV === "production" && process.env.LATENT_RUNTIME === "desktop" &&
    !!process.env.LATENT_SHELL_TOKEN;
  if (scheduled || (!hot && !bundled)) return;
  const port = Number(process.env.PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return;
  scheduled = true;
  after(async () => {
    for (const segment of hot ? ["/w/~/~", "/w/~/settings", "/api/chat/stream"] : ["/w/~/~"]) {
      try {
        const response = await fetch(`http://127.0.0.1:${port}${segment}`, {
          method: "HEAD",
          // Next-Url triggers the intercepted settings dialog, like a click.
          headers: segment === "/api/chat/stream" ? {} : { RSC: "1", "Next-Url": "/w/~" },
          cache: "no-store",
          redirect: "manual",
          signal: AbortSignal.timeout(hot ? 45_000 : 2_000),
        });
        if (response.status >= 500) console.warn("Jarvis route warm-up failed", segment, response.status);
      } catch (error) {
        console.warn("Jarvis route warm-up failed", segment, error);
      }
    }
  });
}
