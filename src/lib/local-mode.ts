/** Enabled by the loopback launcher or the packaged desktop sidecar only. */
export function localMode(): boolean {
  return process.env.LATENT_LOCAL === "1" ||
    (process.env.LATENT_RUNTIME === "desktop" && !!process.env.LATENT_SHELL_TOKEN);
}

// Bind the server to loopback as well. Host alone is not proof of locality.
export function localRequest(request: Pick<Headers, "get">): boolean {
  const host = request.get("host");
  if (!host || !/^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/.test(host)) return false;
  const origin = request.get("origin");
  if (origin !== null && origin !== `http://${host}`) return false;
  const site = request.get("sec-fetch-site");
  return !site || site === "none" || site === "same-origin" ||
    (request.get("sec-fetch-mode") === "navigate" && request.get("sec-fetch-dest") === "document");
}
