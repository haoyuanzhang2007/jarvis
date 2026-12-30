import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  PROJECT_AUTHORS,
  PROJECT_NAME,
  PROJECT_LICENCE,
  PROJECT_REPOSITORY,
  projectAuthorLine,
} from "./project-info";

/**
 * The About box and the landing footer read their credits from this module, and
 * the repository states them again in `LICENSE`, `docs/AUTHORS.md`, `CITATION.cff`
 * and `package.json`. Two copies of a credit line is exactly how one of them
 * ends up missing a name, so the copies are compared here rather than trusted.
 */
function read(file: string): string {
  return readFileSync(path.resolve(process.cwd(), file), "utf8");
}

describe("project info", () => {
  it("uses a consistent name and isolated desktop identity", () => {
    const app = JSON.parse(read("src-tauri/tauri.conf.json"));
    const mac = JSON.parse(read("src-tauri/tauri.macos.conf.json"));
    expect(PROJECT_NAME).toBe("Jarvis");
    expect(JSON.parse(read("package.json")).name).toBe(PROJECT_NAME.toLowerCase());
    expect(app.productName).toBe(PROJECT_NAME);
    expect(app.app.windows[0].title).toBe(PROJECT_NAME);
    expect(mac.app.windows[0].title).toBe(PROJECT_NAME);
    expect(app.identifier).toBe("app.latent.desktop");
    expect(app.bundle.externalBin).toContain("binaries/jarvis-node");
    expect(read("src-tauri/Cargo.toml")).toContain('default-run = "jarvis-desktop"');
  });

  it("ships the same version in the package, shell and server fallback", () => {
    const version = JSON.parse(read("package.json")).version;
    expect(JSON.parse(read("package-lock.json")).packages[""].version).toBe(version);
    expect(JSON.parse(read("src-tauri/tauri.conf.json")).version).toBe(version);
    expect(read("src-tauri/Cargo.toml").split("[build-dependencies]")[0]).toContain(`version = "${version}"`);
    expect(read("src/lib/app-version.ts")).toContain(`?? "${version}"`);
    expect(read("CITATION.cff")).toContain(`version: ${version}`);
  });

  it("names the authors in the files that credit them", () => {
    for (const file of ["docs/AUTHORS.md", "LICENSE"]) {
      const source = read(file);
      for (const author of PROJECT_AUTHORS) {
        expect(source, `${file} must credit ${author}`).toContain(author);
      }
    }
  });

  it("credits both authors in the citation metadata", () => {
    // CFF splits a name into `family-names` and `given-names`, so "Bilel
    // Guembri" never appears as one string and cannot be searched for.
    const citation = read("CITATION.cff");
    for (const [given, family] of [
      ["Bilel", "Guembri"],
      ["Wissal", "Ben Othmen"],
    ]) {
      expect(citation).toContain(`given-names: ${given}`);
      expect(citation).toContain(`family-names: ${family}`);
    }
  });

  it("agrees with package.json on the author line and the licence", () => {
    const pkg = JSON.parse(read("package.json")) as { author?: string; license?: string };
    expect(pkg.author).toBe(projectAuthorLine());
    expect(pkg.license).toBe(PROJECT_LICENCE);
  });

  it("joins the authors into a readable phrase", () => {
    expect(projectAuthorLine()).toBe("Bilel Guembri and Wissal Ben Othmen");
  });

  it("keeps the repository URL a well-formed GitHub link", () => {
    expect(PROJECT_REPOSITORY).toMatch(/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/);
    expect(PROJECT_REPOSITORY).toBe("https://github.com/haoyuanzhang2007/jarvis");
  });
});
