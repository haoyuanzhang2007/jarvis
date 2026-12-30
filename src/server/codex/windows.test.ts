import { expect, it } from "vitest";
import { codexExecutables, pinnedSSH, sshDestination } from "./windows";

it("uses only native executables in installed locations, including paths with spaces", () => {
  const files = codexExecutables(
    {
      USERPROFILE: "C:\\Users\\Alice",
      APPDATA: "D:\\Roaming Data",
      PATH: "E:\\Other",
    },
    "x64",
  );
  expect(files).toContain("C:\\Users\\Alice\\.local\\bin\\codex.exe");
  expect(
    files.some((f) => f.endsWith("x86_64-pc-windows-msvc\\codex\\codex.exe")),
  ).toBe(true);
  expect(files.every((f) => f.endsWith(".exe") && !f.includes("Other"))).toBe(
    true,
  );
  expect(
    codexExecutables(
      { USERPROFILE: "relative", APPDATA: "\\\\share\\test" },
      "x64",
    ),
  ).toEqual([]);
});

const config = "user user\r\nhostname example.net\r\nport 2209\r\n";
it("pins the checked IPv4 route, keeps the host key identity and disallows forwarding", () => {
  const args = pinnedSSH("jarvis-host", config, "192.168.4.15 203.0.113.4\r\n");
  expect(args).toEqual(
    expect.arrayContaining([
      "-b",
      "192.168.4.15",
      "HostName=203.0.113.4",
      "HostKeyAlias=[example.net]:2209",
      "ClearAllForwardings=yes",
      "ProxyJump=none",
      "ProxyCommand=none",
      "ForwardAgent=no",
      "ControlMaster=no",
      "StrictHostKeyChecking=yes",
    ]),
  );
  expect(args.slice(-2)).toEqual([
    "jarvis-host",
    "/opt/jarvis-agent/launch run",
  ]);
});
it("fails closed on missing, ambiguous or changed addresses and untrusted aliases", () => {
  for (const bad of [
    "",
    "utun2",
    "0.0.0.0 203.0.113.4",
    "192.168.0.1 127.0.0.1",
    "192.168.1.1 203.0.113.4 other",
  ])
    expect(() => pinnedSSH("cloud", config, bad)).toThrow();
  expect(() =>
    pinnedSSH(
      "cloud",
      config.replace("example.net", "203.0.113.1"),
      "192.168.1.1 203.0.113.4",
    ),
  ).toThrow();
  expect(() => pinnedSSH("-X", config, "192.168.1.1 203.0.113.4")).toThrow();
  expect(() => sshDestination("hostname example.net\nport 0")).toThrow();
});
