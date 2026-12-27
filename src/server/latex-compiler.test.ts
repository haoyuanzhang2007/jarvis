import { afterEach, describe, expect, it, vi } from "vitest";
import { compileLatex, singleTexPass, texDiagnostic } from "./latex-compiler";
import { bundleEntries, bundleRange, fileBytes } from "./latex-bundle";

describe("offline typesetting boundaries", () => {
  it("never invokes a compiler for an abandoned or disallowed draft", async () => {
    await expect(
      compileLatex("reader", "x", "inline", AbortSignal.abort()),
    ).rejects.toMatchObject({ name: "AbortError" });
    await expect(
      compileLatex("reader", "\\input{other}", "block"),
    ).rejects.toMatchObject({ problem: { issue: "unsafe" } });
    await expect(compileLatex("reader", " ", "block")).rejects.toMatchObject({
      problem: { issue: "invalid" },
    });
  });
  it("uses a single pass only for isolated snippets without references", () => {
    expect(singleTexPass("\\begin{align}a&=1\\end{align}", false)).toBe(true);
    expect(
      singleTexPass(
        "\\begin{tikzpicture}\\draw(0,0)--(1,1);\\end{tikzpicture}",
        false,
      ),
    ).toBe(true);
    for (const source of [
      "\\ref{eq:1}",
      "\\eqref{1}",
      "\\label{a}",
      "\\usepackage{booktabs}",
      "\\cite{example}",
      "remember picture",
    ])
      expect(singleTexPass(source, false)).toBe(false);
    expect(singleTexPass("article", true)).toBe(false);
  });
  it("reports authored line numbers and redacts diagnostic paths", () => {
    const issue = texDiagnostic(
      "error: job.tex:6: Unexpected token in /private/work/test.tex\n other: detail",
      4,
    );
    expect(issue.line).toBe(2);
    expect(issue.detail).not.toMatch(/private|work|other/);
    expect(
      texDiagnostic("error: job.tex:1: Undefined control sequence", 3).line,
    ).toBeUndefined();
    expect(
      texDiagnostic("! LaTeX Error: File `missing.sty' not found.", 2),
    ).toEqual({ issue: "packages", detail: "missing.sty" });
    expect(
      texDiagnostic(
        'warning: This font is mapped to a physical font "cmsy8.pfb".',
        0,
      ),
    ).toEqual({ issue: "packages", detail: "cmsy8.pfb" });
  });
});

describe("versioned package downloads", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("rejects an unverified file index before using its names", () => {
    expect(() => bundleEntries(Buffer.from("partial 512 6\n"))).toThrow(
      "version",
    );
  });
  it("reads only a verified regular file at the exact offset", () => {
    const bytes = Buffer.alloc(516);
    bytes.write("math.tfm");
    bytes.write("00000000004", 124);
    bytes.write("test", 512);
    const expected = { name: "math.tfm", offset: 1024, size: 4 };
    expect(fileBytes(bytes, 512, expected).toString()).toBe("test");
    expect(() => fileBytes(bytes, 513, expected)).toThrow();
    expect(() =>
      fileBytes(bytes, 512, { ...expected, name: "other.tfm" }),
    ).toThrow();
    expect(() => fileBytes(bytes, 512, { ...expected, size: 3 })).toThrow();
    bytes[156] = 50;
    expect(() => fileBytes(bytes, 512, expected)).toThrow();
  });
  it("never falls back to an unbounded transfer", async () => {
    const fetch = vi.fn(
      async () => new Response("unexpected", { status: 200 }),
    );
    vi.stubGlobal("fetch", fetch);
    const { signal } = new AbortController();
    await expect(bundleRange(-1, 10, signal)).rejects.toThrow("version");
    await expect(bundleRange(0, 1e9, signal)).rejects.toThrow("version");
    await expect(bundleRange(0, 12, AbortSignal.abort())).rejects.toMatchObject(
      { name: "AbortError" },
    );
    expect(fetch).not.toHaveBeenCalled();
    await expect(bundleRange(5, 12, signal)).rejects.toThrow("version");
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith(
      expect.stringMatching(/^https:\/\/data1b\.fullyjustified\.net\//),
      expect.objectContaining({
        redirect: "error",
        credentials: "omit",
        headers: expect.objectContaining({ Range: "bytes=5-11" }),
      }),
    );
  });
});
