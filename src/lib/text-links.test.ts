import { describe, expect, it } from "vitest";
import { textLinks } from "./text-links";

describe("addresses in prose", () => {
  it("keeps the complete address and leaves Chinese punctuation and following words outside", () => {
    const text = "🔗详见https://example.org/词条_(abc)?q=鱼#第一节，另见（www.example.org/目录）。";
    const links = textLinks(text);
    expect(links.map(link => link.href)).toEqual([
      "https://example.org/词条_(abc)?q=鱼#第一节", "https://www.example.org/目录",
    ]);
    expect(links.map(link => text.slice(link.start, link.end))).toEqual(links.map(link => link.text));
  });

  it("balances punctuation and skips nested website prefixes inside a single URL", () => {
    const url = "https://example.org/a(b(c))?next=https://www.example.org/test[1]";
    expect(textLinks("(" + url + ").")).toEqual([{ text: url, href: url, start: 1, end: 1 + url.length }]);
    expect(textLinks("HTTPS://EXAMPLE.ORG/x!")[0].href).toBe("HTTPS://EXAMPLE.ORG/x");
  });

  it.each(["xwww.example.org", "abc@www.example.org", "https://bad:pw@example.org",
    "https:////host", "http://tauri.localhost/", "https://[", "www.", "file:///notes", "https://example.org\\oops"])(
    "does not invent a destination for %s", input => expect(textLinks(input)).toEqual([]),
  );
});
