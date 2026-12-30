import { constants, type Stats } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import { windowsHost } from "@/lib/desktop-host";

// On Windows the native supervisor sets a protected DACL for the current
// SID and SYSTEM before starting this server. Refuse file exchange if it
// couldn't establish that directory. Do not interpret POSIX mode bits there.
export function privateEntry(info: Stats) {
  return (
    !info.isSymbolicLink() &&
    (windowsHost()
      ? process.env.JARVIS_PRIVATE_FILES === "1"
      : info.uid === process.getuid?.() && !(info.mode & 0o077))
  );
}

export async function openPrivateFile(path: string) {
  if (!windowsHost())
    return open(
      path,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
  const info = await lstat(path, { bigint: true });
  if (
    !info.isFile() ||
    info.nlink !== BigInt(1) ||
    info.isSymbolicLink() ||
    process.env.JARVIS_PRIVATE_FILES !== "1" ||
    (await realpath(path)).toLowerCase() !== path.toLowerCase()
  )
    throw new Error("Unavailable private file");
  const file = await open(path, "r");
  try {
    const current = await file.stat({ bigint: true });
    if (
      info.ino !== current.ino ||
      info.dev !== current.dev ||
      current.nlink !== BigInt(1)
    )
      throw new Error("File changed");
    return file;
  } catch (error) {
    await file.close();
    throw error;
  }
}
