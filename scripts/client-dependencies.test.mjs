import { describe, expect, it } from "vitest";
import { clientDependencies } from "./client-dependencies.mjs";

const scan = (source) => clientDependencies("screen.tsx", source);
describe("client bundle dependency scan", () => {
  it("excludes erased references and strings in comments and JSX", () => {
    const result = scan(`
      "use client";
      // import { PrismaClient } from "node:fs";
      import type { Request } from "@/server/agent/downloads";
      import { type Page } from "@/server/queries";
      export type { Metadata } from "@/server/metadata";
      export { type Auth } from "@/server/auth";
      type Test = import("node:crypto").Hash;
      export default () => <pre>{"import('node:os')"}</pre>;
    `);
    expect(result.client).toBe(true);
    expect([...result.imports]).toEqual([]);
  });

  it("tracks values in mixed imports, side effects, and re-exports", () => {
    const result = scan(`
      import { type Name, page } from "./page";
      import server, { type Settings } from "./server";
      export { type Name, sign } from "node:crypto";
      export * from "./helper";
      export * as File from "node:fs";
      import "node:process";
    `);
    expect([...result.imports]).toEqual(["./page", "./server", "node:crypto", "./helper", "node:fs", "node:process"]);
  });

  it("tracks calls behind lazy routes and CommonJS require", () => {
    const result = scan(`
      import fs = require("node:fs");
      const read = () => require("node:path").resolve();
      const button = <button onClick={async () => await import("./picker")} />;
      void import(\`node:fs/promises\`);
    `);
    expect([...result.imports]).toEqual(["node:fs", "node:path", "./picker", "node:fs/promises"]);
  });

  it("only treats a file-level server directive as a module boundary", () => {
    expect(scan(`"use strict"; "use server"; export const action = async () => {};`).server).toBe(true);
    expect(scan(`function nested() { "use server"; } import "node:fs";`).server).toBe(false);
  });
});
