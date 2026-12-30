// Only the local Node desktop server owns outbound networking. Never change
// the browser, edge middleware, build process or hosted runtime.
export async function register() {
  if (
    process.env.NEXT_RUNTIME === "nodejs" &&
    process.env.LATENT_RUNTIME === "desktop" &&
    (process.platform === "darwin" || process.platform === "win32")
  ) {
    const { installDesktopProxy } = await import("./server/desktop-proxy");
    await installDesktopProxy();
  }
}
