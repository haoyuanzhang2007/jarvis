import { platform } from "node:os";

// Read the host at runtime. A standalone server can be packaged for a
// different OS than the one that ran next build. This is a feature check,
// never a substitute for the request, identity and local-mode checks.
export function windowsHost() {
  return platform() === "win32";
}

export function supportsDesktopServices() {
  return platform() === "darwin" || windowsHost();
}
