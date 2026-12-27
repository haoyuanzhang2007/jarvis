import type { JSONContent } from "@tiptap/core";

export const PRESENT_PAGE = "latent:present-page";
export function presentPage(pageId: string, blockIndex?: number) {
  window.dispatchEvent(
    new CustomEvent(PRESENT_PAGE, { detail: { pageId, blockIndex } }),
  );
}

export type PageSlide = { first: number; last: number; content: JSONContent[] };

function blank(node: JSONContent) {
  return (
    node.type === "paragraph" &&
    (!node.content?.length ||
      node.content.every(
        (child) => child.type === "text" && !child.text?.trim(),
      ))
  );
}

/** Preserve interior paragraph spacing. Schema-generated trailing paragraphs,
 * consecutive dividers and blank sections do not create empty slides. */
export function pageSlides(blocks: readonly JSONContent[]): PageSlide[] {
  const slides: PageSlide[] = [];
  let first = -1,
    last = -1;
  for (let i = 0; i <= blocks.length; i++) {
    if (i === blocks.length || blocks[i].type === "horizontalRule") {
      if (first >= 0)
        slides.push({ first, last, content: blocks.slice(first, last + 1) });
      first = last = -1;
    } else if (!blank(blocks[i])) {
      if (first === -1) first = i;
      last = i;
    }
  }
  return slides;
}
/** Slide zero is always the page title. A divider points to the next section. */
export function startSlide(slides: PageSlide[], index?: number) {
  if (index === undefined || index < 0 || !slides.length) return 0;
  const at = slides.findIndex((s) => index <= s.last);
  return at < 0 ? slides.length : at + 1;
}

export function slideKey(key: string, index: number, last: number) {
  switch (key) {
    case "Home":
      return 0;
    case "End":
      return last;
    case "ArrowLeft":
    case "ArrowUp":
    case "PageUp":
      return Math.max(0, index - 1);
    case "ArrowRight":
    case "ArrowDown":
    case "PageDown":
    case " ":
      return Math.min(index + 1, last);
    default:
      return null;
  }
}

/** Avoid unreadable text on a long section. Beyond this point, the audience
 * can scroll and still reach the navigation controls. */
export function slideScale(
  width: number,
  height: number,
  contentHeight: number,
) {
  const x = Math.max(0, width - 48) / 720;
  const y = Math.max(0, height - 112) / Math.max(1, contentHeight);
  return Math.min(
    x,
    Math.max(Math.min(1, x), Math.min((width * 0.86) / 720, y, 2.9)),
  );
}

/** Keep a one-based position for old pages without block ids. Prefer the
 * original block when dividers have moved since the link was copied. */
export function presentationLink(
  href: string,
  slides: PageSlide[],
  index: number,
) {
  const url = new URL(href);
  url.searchParams.set("slide", String(index + 1));
  const id = slides[index - 1]?.content[0]?.attrs?.id;
  url.hash =
    typeof id === "string" && id.length <= 180 ? encodeURIComponent(id) : "";
  return url.href;
}

export function linkedSlide(href: string, slides: PageSlide[]): number | null {
  const url = new URL(href);
  const value = url.searchParams.get("slide");
  if (!value || !/^[1-9]\d{0,6}$/.test(value)) return null;
  if (url.hash.length > 1) {
    let id: string;
    try {
      id = decodeURIComponent(url.hash.slice(1));
    } catch {
      return null;
    }
    const found = slides.findIndex((slide) =>
      slide.content.some((block) => block.attrs?.id === id),
    );
    if (found >= 0) return found + 1;
  }
  const position = Number(value) - 1;
  return position <= slides.length ? position : null;
}
