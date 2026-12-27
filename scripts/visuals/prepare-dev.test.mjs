import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { preparePdfSource } from "./prepare-dev.cjs";

it("leaves files and existing runtime URL constructors intact", () => {
  const code = 'new URL(".",base); new URL("worker.mjs",base); new globalThis.URL(".", base);';
  const expected = 'new globalThis.URL(".",base); new URL("worker.mjs",base); new globalThis.URL(".", base);';
  expect(preparePdfSource(code)).toBe(expected);
  expect(preparePdfSource(expected)).toBe(expected);
});

it("keeps both directory probes in the installed PDF.js decoders as runtime URLs", () => {
  const require = createRequire(import.meta.url);
  const original = readFileSync(require.resolve("unpdf/pdfjs"), "utf8");
  const prepared = preparePdfSource(original);
  expect(prepared.match(/new globalThis\.URL\(`\.`,/g)).toHaveLength(2);
  expect(prepared.replaceAll("new globalThis.URL(`.`,", "new URL(`.`,") === original).toBe(true);
});
