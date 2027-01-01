import { describe, expect, it } from "vitest";
import {
  parseLinkMeta,
  resolveUrl,
  truncateMeta,
  type LinkPreviewMeta,
} from "@/lib/link-preview-meta";

/**
 * F6 — link preview metadata extraction.
 *
 * `link-preview-meta` parses a raw HTML string (NO network, no DOM) into the
 * shape the bookmark/link-preview card consumes: `{ title, description, image,
 * favicon, siteName, url }`. Resolution of relative URLs, HTML entity decoding
 * and malformed-markup tolerance are all pure string work, and nothing here may
 * ever throw — a hostile page can hand us any bytes.
 */

const webpage = `<!doctype html>
<html><head>
  <title>Fallback &amp; Title</title>
  <meta name="description" content="HTML description">
  <meta property="og:title" content="OG &amp; Title">
  <meta property="og:description" content="OG description">
  <meta property="og:site_name" content="Example Site">
  <meta property="og:image" content="/images/hero.png">
  <meta property="og:url" content="/posts/1">
  <link rel="icon" href="/favicon.ico">
</head><body></body></html>`;

describe("parseLinkMeta / OpenGraph priority", () => {
  it("reads og:* first and resolves relative URLs against the base", () => {
    const meta = parseLinkMeta(webpage, { baseUrl: "https://example.com/posts/1" });
    expect(meta).toEqual({
      title: "OG & Title",
      description: "OG description",
      image: "https://example.com/images/hero.png",
      favicon: "https://example.com/favicon.ico",
      siteName: "Example Site",
      url: "https://example.com/posts/1",
    });
  });

  it("falls back to twitter:* then plain HTML when OpenGraph is absent", () => {
    const html = `<head>
      <title>Plain Title</title>
      <meta name="description" content="Plain description">
      <meta name="twitter:title" content="Tweet title">
    </head>`;
    const meta = parseLinkMeta(html, { baseUrl: "https://example.com" });
    // twitter:title beats <title>; twitter has no description so the
    // meta[name=description] tag wins.
    expect(meta.title).toBe("Tweet title");
    expect(meta.description).toBe("Plain description");
  });

  it("prefers og:image over twitter:image and decodes entities in URLs", () => {
    const html = `<head>
      <meta name="twitter:image" content="https://t.co/twitter.png">
      <meta property="og:image" content="/img?a=1&amp;b=2">
    </head>`;
    expect(parseLinkMeta(html, { baseUrl: "https://example.com" }).image).toBe(
      "https://example.com/img?a=1&b=2",
    );
  });

  it("uses og:url, then <link rel=canonical>, then the base URL", () => {
    const canonical = `<head><link rel="canonical" href="https://canonical.example/x"></head>`;
    expect(parseLinkMeta(canonical).url).toBe("https://canonical.example/x");
    expect(parseLinkMeta("<head></head>", { baseUrl: "https://base.example/y" }).url).toBe(
      "https://base.example/y",
    );
  });

  it("accepts attributes in any order and mixed case", () => {
    const html = `<HEAD>
      <META CONTENT="Reversed" PROPERTY="og:title">
      <META name='twitter:description' content='From twitter'>
    </HEAD>`;
    const meta = parseLinkMeta(html);
    expect(meta.title).toBe("Reversed");
    expect(meta.description).toBe("From twitter");
  });
});

describe("parseLinkMeta / favicon + siteName", () => {
  it("recognises shortcut icon and apple-touch-icon rel values", () => {
    expect(
      parseLinkMeta(`<link rel="shortcut icon" href="/s.ico">`, { baseUrl: "https://a.com/x" })
        .favicon,
    ).toBe("https://a.com/s.ico");
    expect(
      parseLinkMeta(`<link rel="apple-touch-icon" href="/a.png">`, {
        baseUrl: "https://a.com/x",
      }).favicon,
    ).toBe("https://a.com/a.png");
  });

  it("leaves favicon/siteName undefined when the markup omits them", () => {
    const meta = parseLinkMeta("<head><title>Only</title></head>");
    expect(meta.favicon).toBeUndefined();
    expect(meta.siteName).toBeUndefined();
  });

  it("reads application-name as a siteName fallback", () => {
    expect(parseLinkMeta(`<meta name="application-name" content="My App">`).siteName).toBe(
      "My App",
    );
  });
});

describe("parseLinkMeta / entities + malformed markup", () => {
  it("decodes named, decimal and hex entities in text", () => {
    const html = `<title>It&#39;s &quot;fine&quot; &#x2713;</title>`;
    expect(parseLinkMeta(html).title).toBe('It\'s "fine" \u2713');
  });

  it("collapses whitespace runs in text fields", () => {
    expect(parseLinkMeta("<title>\n  Multi\n  Line \n</title>").title).toBe("Multi Line");
  });

  it("does not double-decode escaped entities (&amp;lt; stays literal)", () => {
    expect(parseLinkMeta(`<meta property="og:title" content="&amp;lt;">`).title).toBe("&lt;");
  });

  it("never throws on malformed entities, unterminated tags or garbage", () => {
    expect(parseLinkMeta(`<meta property="og:title" content="bad &#x110000; ref">`).title).toBe(
      "bad \uFFFD ref",
    );
    // Unterminated tag (no closing ">") is ignored, the valid <title> survives.
    expect(parseLinkMeta(`<title>Safe</title><meta property="og:title" content="Oops"`).title).toBe(
      "Safe",
    );
    expect(() => parseLinkMeta("<div><p>no head here")).not.toThrow();
    expect(parseLinkMeta("")).toEqual({});
    expect(parseLinkMeta("<")).toEqual({});
  });

  it("ignores a non-http(s) og:image instead of leaking a javascript: URL", () => {
    const html = `<meta property="og:image" content="javascript:alert(1)">`;
    expect(parseLinkMeta(html, { baseUrl: "https://example.com" }).image).toBeUndefined();
  });
});

describe("bookmark fallbacks", () => {
  const baseUrl = "https://docs.example/blog/entry";
  it("ignores false tags in script strings, comments and SVG", () => {
    const meta = parseLinkMeta(`
      <!-- <meta property='og:title' content='Fake'> -->
      <script>const x = '<meta property="og:image" content="/not-real">';</script>
      <meta name="description" content="3 > 2 &amp; more">
      <svg><title>Not the title</title></svg>
      <article><h1>中文 <em>标题</em></h1><img width="1" height="1" src="pixel">
       <img alt="Forest in the rain" width="500" src="forest.jpg"></article>`, { baseUrl });
    expect(meta).toMatchObject({ title: "中文 标题", description: "3 > 2 & more", image: "https://docs.example/blog/forest.jpg" });
  });
  it("resolves declared thumbnails and icons against the document base", () => {
    expect(parseLinkMeta(`<base href="/assets/"><link rel="image_src" href="cover.png">
      <link rel="icon" href="icon.png">`, { baseUrl })).toMatchObject({
      url: baseUrl, image: "https://docs.example/assets/cover.png", favicon: "https://docs.example/assets/icon.png",
    });
  });
  it("accepts an article graph while giving a declared social title priority", () => {
    const meta = parseLinkMeta(`<meta property="og:title" content="Social">
      <script type="application/ld+json">{"@graph":[{"@type":"NewsArticle","headline":"Title",
      "description":"Article summary","image":[{"url":"/photo.jpg"}]}]}</script>`, { baseUrl });
    expect(meta).toMatchObject({ title: "Social", description: "Article summary", image: "https://docs.example/photo.jpg" });
  });
  it("falls back to the heading's visible introduction on a plain site", () => {
    const intro = "这是一段用于检验书签预览的中文简介。";
    const markup = `<div><h1>演示</h1><p>短句</p><p>这是一段<span hidden>内部标签</span>用于<em>检验</em>书签预览的中文简介。</p></div>`;
    expect(parseLinkMeta(markup)).toEqual({ title: "演示", description: intro });
    expect(parseLinkMeta("<h1>Example Domain</h1><p>A short introduction<br>to this website.")).toEqual({
      title: "Example Domain", description: "A short introduction to this website.",
    });
    expect(parseLinkMeta(markup + "<article><p>Official article introduction.</p></article>").description)
      .toBe("Official article introduction.");
    expect(parseLinkMeta('<meta property="og:description" content="Official">' + markup).description).toBe("Official");
  });

  it("allows a lone body paragraph on a titled site but not arbitrary UI copy", () => {
    const text = "A single paragraph explains this simple example site.";
    const page = "<title>Plain</title><body>  <p>" + text + "</p>";
    expect(parseLinkMeta(page + "<script src=/s.js></script>")).toEqual({title:"Plain", description:text});
    expect(parseLinkMeta(page + "<form><input type=password></form>").description).toBeUndefined();
    expect(parseLinkMeta(page + "<p>Other unrelated text</p>").description).toBeUndefined();
    expect(parseLinkMeta(page + "extra nonparagraph copy").description).toBeUndefined();
  });

  it("excludes boilerplate, hidden UI, unrelated paragraphs and title repetitions", () => {
    const sentence = "<p>This unrelated UI text must never appear on a card.</p>";
    expect(parseLinkMeta(sentence)).toEqual({});
    expect(parseLinkMeta("<h1>A very long title on a page</h1><p>A very long title on a page</p>").description).toBeUndefined();
    expect(parseLinkMeta("<section><h1>Hi</h1></section>" + sentence).description).toBeUndefined();
    for (const attr of ["hidden", "aria-hidden=true", "role=dialog", "id=cookie-banner", 'style="display: none;"']) {
      expect(parseLinkMeta(`<main ${attr}>${sentence}</main>`)).toEqual({});
      expect(parseLinkMeta(`<h1>Visible</h1><p ${attr}>This text is long enough to appear in a summary.</p>`).description).toBeUndefined();
    }
    expect(parseLinkMeta("<h1>Title</h1><p>We use cookies to improve your experience.</p>").description).toBeUndefined();
    for (const tag of ["footer", "nav", "form", "dialog", "aside"]) {
      expect(parseLinkMeta(`<main><${tag}>${sentence}</${tag}></main>`).description).toBeUndefined();
    }
  });

  it("uses an article introduction, never an arbitrary navigation or tracking image", () => {
    const intro = "An article about local mountains and streams.";
    const meta = parseLinkMeta(`<nav><img src="/logo.png"></nav><main><p>${intro}</p>
      <img src="/image" width="1" alt="analytics"><img src="/avatar.png" width="512"></main>`, { baseUrl });
    expect(meta.description).toBe(intro);
    expect(meta.image).toBeUndefined();
  });
});

describe("resolveUrl", () => {
  it("resolves root-relative, path-relative and protocol-relative hrefs", () => {
    expect(resolveUrl("https://a.com/dir/page", "/img.png")).toBe("https://a.com/img.png");
    expect(resolveUrl("https://a.com/dir/page", "img.png")).toBe("https://a.com/dir/img.png");
    expect(resolveUrl("https://a.com/dir/page", "//cdn.a.com/i.png")).toBe(
      "https://cdn.a.com/i.png",
    );
  });

  it("returns an absolute href unchanged even without a base", () => {
    expect(resolveUrl(undefined, "https://x.io/a")).toBe("https://x.io/a");
  });

  it("refuses non-http(s) schemes and unresolvable relative hrefs", () => {
    expect(resolveUrl("https://a.com", "javascript:alert(1)")).toBeNull();
    expect(resolveUrl("https://a.com", "mailto:x@y.com")).toBeNull();
    expect(resolveUrl("https://a.com", "data:image/png;base64,AAAA")).toBeNull();
    expect(resolveUrl("", "img.png")).toBeNull();
    expect(resolveUrl("not a url", "/x")).toBeNull();
    expect(resolveUrl("https://a.com", "   ")).toBeNull();
  });
});

describe("truncateMeta", () => {
  const long = "x".repeat(40);

  it("leaves text within the limit untouched", () => {
    const meta = truncateMeta({ title: "Hello" }, { max: 20 });
    expect(meta.title).toBe("Hello");
  });

  it("caps title/description/siteName with an ellipsis and never exceeds max", () => {
    const meta = truncateMeta(
      { title: long, description: long, siteName: long },
      { max: 10 },
    );
    expect(meta.title).toBe(`${"x".repeat(9)}\u2026`);
    expect(meta.title?.length).toBe(10);
    expect(meta.description?.endsWith("\u2026")).toBe(true);
    expect(meta.siteName?.length).toBeLessThanOrEqual(10);
  });

  it("trims a trailing space before appending the ellipsis", () => {
    expect(truncateMeta({ title: "hello  world" }, { max: 8 }).title).toBe("hello\u2026");
  });

  it("drops text fields when max is zero and keeps URL-valued fields", () => {
    const meta = truncateMeta(
      { title: "Hello", description: "World", image: "https://a.com/i.png", url: "https://a.com" },
      { max: 0 },
    );
    expect(meta.title).toBeUndefined();
    expect(meta.description).toBeUndefined();
    expect(meta.image).toBe("https://a.com/i.png");
    expect(meta.url).toBe("https://a.com");
  });

  it("returns a new object and does not mutate the input", () => {
    const input: LinkPreviewMeta = { title: long, image: "https://a.com/i.png" };
    const out = truncateMeta(input, { max: 5 });
    expect(input.title).toBe(long);
    expect(out).not.toBe(input);
    expect(out.title).toBe(`${"x".repeat(4)}\u2026`);
  });
});
