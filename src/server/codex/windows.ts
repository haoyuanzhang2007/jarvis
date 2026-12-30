import { execFile } from "node:child_process";
import { isIPv4 } from "node:net";
import { win32 } from "node:path";
import { promisify } from "node:util";

// No shell, PATH lookup, npm.cmd shim or executable path from a web request.
export function codexExecutables(
  env: Readonly<Record<string, string | undefined>>,
  arch: string,
) {
  const files = new Set<string>();
  function add(root: string | undefined, ...parts: string[]) {
    if (root && /^[a-z]:\\/i.test(root))
      files.add(win32.join(root, ...parts, "codex.exe"));
  }
  add(env.USERPROFILE, ".local", "bin");
  add(env.LOCALAPPDATA, "Programs", "Codex", "resources");
  add(env.LOCALAPPDATA, "Programs", "OpenAI", "Codex", "resources");
  add(env.ProgramFiles, "Codex", "resources");
  const target = (arch === "arm64" ? "aarch64" : "x86_64") + "-pc-windows-msvc";
  const pkg = "codex-win32-" + (arch === "arm64" ? "arm64" : "x64");
  for (const [root, sub] of [
    [env.APPDATA, "npm"],
    [env.ProgramFiles, "nodejs"],
  ] as const) {
    const npm = [sub, "node_modules", "@openai"];
    for (const nested of [
      ["codex", "node_modules", "@openai", pkg],
      [pkg],
      ["codex"],
    ]) {
      add(root, ...npm, ...nested, "vendor", target, "codex");
    }
  }
  return [...files];
}

const options = [
  "-4",
  "-T",
  "-o",
  "ControlMaster=no",
  "-o",
  "ControlPath=none",
  "-o",
  "ProxyCommand=none",
  "-o",
  "ProxyJump=none",
  "-o",
  "BatchMode=yes",
  "-o",
  "IdentitiesOnly=yes",
  "-o",
  "ClearAllForwardings=yes",
  "-o",
  "ForwardAgent=no",
  "-o",
  "ForwardX11=no",
  "-o",
  "PermitLocalCommand=no",
  "-o",
  "StrictHostKeyChecking=yes",
  "-o",
  "UpdateHostKeys=no",
  "-o",
  "ConnectTimeout=16",
  "-o",
  "ServerAliveInterval=8",
  "-o",
  "ServerAliveCountMax=2",
];

export function sshDestination(config: string) {
  const name = config.match(/^hostname ([^\s]+)\r?$/im)?.[1];
  const port = Number(config.match(/^port (\d+)\r?$/im)?.[1]);
  if (
    !name ||
    !/^[a-z0-9][a-z0-9.-]{0,252}$/i.test(name) ||
    !(port > 0 && port < 65536)
  )
    throw new Error("setup");
  return { name, port };
}

export function pinnedSSH(alias: string, config: string, route: string) {
  if (!/^[A-Za-z][A-Za-z0-9_-]{0,62}$/.test(alias)) throw new Error("setup");
  const { name, port } = sshDestination(config);
  const [source, address, extra] = route.trim().split(/\s+/);
  if (
    extra ||
    !isIPv4(source) ||
    !isIPv4(address) ||
    [source, address].some((a) =>
      /^(0|127|169\.254|22[4-9]|23\d|24\d|25[0-5])\./.test(a),
    ) ||
    (isIPv4(name) && address !== name)
  )
    throw new Error("direct");
  // Pin the exact address whose selected route was checked. The known_hosts
  // key must still correspond to the configured hostname, including its port.
  return [
    ...options,
    "-b",
    source,
    "-o",
    "HostName=" + address,
    "-o",
    "HostKeyAlias=" + (port === 22 ? name : "[" + name + "]:" + port),
    alias,
    "/opt/jarvis-agent/launch run",
  ];
}

const physicalRoute = [
  "$ErrorActionPreference='Stop'",
  "$hardware=@(Get-NetAdapter -Physical | Where-Object Status -eq 'Up' | ForEach-Object { $_.ifIndex })",
  "foreach ($ip in [Net.Dns]::GetHostAddresses($env:JARVIS_ROUTE_TARGET)) {",
  "  if ($ip.AddressFamily -ne [Net.Sockets.AddressFamily]::InterNetwork) {continue}",
  "  $best=@(Find-NetRoute -RemoteIPAddress $ip.IPAddressToString -ErrorAction SilentlyContinue)",
  "  $source=$best | Where-Object { $_.IPAddress -and $hardware -contains $_.InterfaceIndex } | Select-Object -First 1",
  "  if ($source -and ($best | Where-Object { $_.DestinationPrefix -and $_.InterfaceIndex -eq $source.InterfaceIndex })) {",
  "    Write-Output ($source.IPAddress + ' ' + $ip.IPAddressToString); exit 0",
  "  }",
  "}",
  "exit 1",
].join("\n");

export async function windowsTransport(
  alias: string,
  home: string,
  signal: AbortSignal,
) {
  const root = process.env.SystemRoot;
  if (
    !root ||
    !/^[a-z]:\\/i.test(root) ||
    !/^[A-Za-z][A-Za-z0-9_-]{0,62}$/.test(alias)
  )
    throw new Error("setup");
  const system = win32.join(root, "System32");
  const exe = win32.join(system, "OpenSSH", "ssh.exe");
  const ps = win32.join(system, "WindowsPowerShell", "v1.0", "powershell.exe");
  const env = {
    NODE_ENV: process.env.NODE_ENV,
    SystemRoot: root,
    WINDIR: root,
    USERPROFILE: home,
    HOME: home,
    USERNAME: process.env.USERNAME,
    ProgramData: process.env.ProgramData,
    TEMP: process.env.TEMP,
    TMP: process.env.TMP,
    PATH: system,
  };
  const common = {
    signal,
    timeout: 7000,
    maxBuffer: 128 * 1024,
    windowsHide: true,
    env,
  };
  const { stdout: config } = await promisify(execFile)(
    exe,
    ["-G", ...options, alias],
    common,
  );
  const { name } = sshDestination(config);
  const { stdout } = await promisify(execFile)(
    ps,
    ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", physicalRoute],
    {
      ...common,
      env: { ...env, JARVIS_ROUTE_TARGET: name },
    },
  );
  return { exe, args: pinnedSSH(alias, config, stdout), env };
}
