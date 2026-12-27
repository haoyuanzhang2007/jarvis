import { PrismaClient } from "@prisma/client";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";

/** An in-memory desktop schema on a private ephemeral loopback socket.
 * No test here inherits DATABASE_URL. */
export async function embeddedDatabase() {
  const engine = new PGlite();
  const socket = new PGLiteSocketServer({ db: engine, host: "127.0.0.1", port: 0, maxConnections: 3 });
  let started = false;
  try {
    await engine.waitReady;
    const migrations = join(process.cwd(), "prisma", "migrations");
    for (const name of (await readdir(migrations)).sort().filter(n => /^\d/.test(n))) {
      await engine.exec(await readFile(join(migrations, name, "migration.sql"), "utf8"));
    }
    await socket.start();
    started = true;
    const address = socket.getServerConn();
    if (!/^127\.0\.0\.1:[1-9]\d+$/.test(address)) throw new Error("Invalid local test socket");
    const client = new PrismaClient({
      datasourceUrl: `postgresql://postgres@${address}/postgres?connection_limit=1&pgbouncer=true&sslmode=disable`, log: [],
    });
    return {
      client, async close() {
        try { await client.$disconnect(); } finally {
          try { await socket.stop(); } finally { await engine.close(); }
        }
      },
    };
  } catch (error) {
    if (started) await socket.stop();
    await engine.close();
    throw error;
  }
}
