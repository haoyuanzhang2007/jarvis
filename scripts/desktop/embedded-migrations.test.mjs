import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
const { migrationsCurrent } = require("./embedded-db.cjs");

describe("packaged embedded database migration history", () => {
  let folder, rows, db;
  function migration(name) {
    const body = "SELECT 1; -- " + name + "\n";
    mkdirSync(join(folder, name));
    writeFileSync(join(folder, name, "migration.sql"), body);
    return {
      migration_name: name,
      checksum: createHash("sha256").update(body).digest("hex"),
      finished_at: new Date(),
      rolled_back_at: null,
      applied_steps_count: 1,
    };
  }

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), "latent-history-"));
    writeFileSync(join(folder, "migration_lock.toml"), '# Prisma\nprovider = "postgresql"\n');
    rows = [migration("02_second"), migration("01_first")];
    db = { query: vi.fn(async () => ({ rows })) };
  });
  afterEach(() => rmSync(folder, { recursive: true, force: true }));

  it("accepts a complete history regardless of order and rechecks a restored database", async () => {
    expect(await migrationsCurrent(db, folder)).toBe(true);
    expect(db.query).toHaveBeenCalledWith(expect.stringMatching(/^SELECT .*public\."_prisma_migrations"/), [3]);
    rows.pop();
    expect(await migrationsCurrent(db, folder)).toBe(false);
  });

  it.each([
    ["unfinished", { finished_at: null }],
    ["rolled back", { rolled_back_at: new Date() }],
    ["incomplete", { applied_steps_count: 0 }],
    ["renamed", { migration_name: "old_name" }],
    ["wrong checksum", { checksum: "" }],
    ["duplicate name", { migration_name: "01_first" }],
  ])("keeps Prisma in charge for a %s migration", async (_reason, change) => {
    Object.assign(rows[0], change);
    expect(await migrationsCurrent(db, folder)).toBe(false);
  });

  it("detects an edited file, a missing migration and an extra deployment", async () => {
    const file = join(folder, "02_second", "migration.sql");
    writeFileSync(file, "SELECT 2;\n");
    expect(await migrationsCurrent(db, folder)).toBe(false);
    rmSync(file);
    expect(await migrationsCurrent(db, folder)).toBe(false);
    rmSync(join(folder, "02_second"), { recursive: true });
    expect(await migrationsCurrent(db, folder)).toBe(false);
  });

  it("defers fresh, unknown and upgraded installations to the existing deployment path", async () => {
    db.query.mockRejectedValueOnce(new Error("no history yet"));
    expect(await migrationsCurrent(db, folder)).toBe(false);
    migration("03_upgrade");
    expect(await migrationsCurrent(db, folder)).toBe(false);
    rmSync(join(folder, "03_upgrade"), { recursive: true });
    writeFileSync(join(folder, "migration_lock.toml"), 'provider = "mysql"');
    expect(await migrationsCurrent(db, folder)).toBe(false);
    writeFileSync(join(folder, "migration_lock.toml"), 'provider = "postgresql"\nunknown = true\n');
    expect(await migrationsCurrent(db, folder)).toBe(false);
    expect(await migrationsCurrent(db, join(folder, "missing"))).toBe(false);
  });
});
