import { expect, it } from "vitest";
import {
  presentationLink,
  linkedSlide,
  pageSlides,
  slideKey,
  slideScale,
  startSlide,
} from "./presentation";

const blank = { type: "paragraph" };
const text = { type: "paragraph", content: [{ type: "text", text: "One" }] };
const divider = { type: "horizontalRule" };
const visual = { type: "interactiveVisual", attrs: { kind: "html" } };

it("keeps the title and ignores empty pages and leading, trailing or repeated dividers", () => {
  expect(pageSlides([divider, blank, divider])).toEqual([]);
  const blocks = [
    blank,
    text,
    blank,
    visual,
    blank,
    divider,
    divider,
    blank,
    text,
    blank,
  ];
  const deck = pageSlides(blocks);
  expect(deck).toEqual([
    { first: 1, last: 3, content: [text, blank, visual] },
    { first: 8, last: 8, content: [text] },
  ]);
  expect(startSlide(deck)).toBe(0);
  expect(startSlide(deck, 2)).toBe(1);
  expect(startSlide(deck, 5)).toBe(2);
  expect(startSlide(deck, 9)).toBe(2);
  expect(startSlide([], 0)).toBe(0);
});
it("keeps nested dividers inside toggles and tables", () => {
  const toggle = { type: "toggle", content: [text, divider, text] };
  expect(pageSlides([toggle, visual])[0]?.content).toEqual([toggle, visual]);
});
it("does not wrap, handles arrows and leaves unrelated keys alone", () => {
  expect(slideKey("ArrowLeft", 0, 3)).toBe(0);
  expect(slideKey("ArrowDown", 0, 3)).toBe(1);
  expect(slideKey(" ", 3, 3)).toBe(3);
  expect(slideKey("End", 1, 3)).toBe(3);
  expect(slideKey("a", 1, 3)).toBe(null);
});
it("fits short slides and avoids shrinking long ones below normal page scale", () => {
  expect(slideScale(1440, 900, 220)).toBeCloseTo(1.72);
  expect(slideScale(1440, 900, 4000)).toBe(1);
  expect(slideScale(710, 500, 930)).toBeLessThan(1);
});
it("reopens the same slide, preferring its stable first block after insertions", () => {
  const before = "https://localhost/w/personal/course";
  const block = { ...text, attrs: { id: "a/b 中文" } };
  const slides = pageSlides([text, divider, block]);
  const href = presentationLink(before, slides, 2);
  expect(linkedSlide(href, slides)).toBe(2);
  expect(linkedSlide(href, pageSlides([block, divider, text]))).toBe(1);
  expect(linkedSlide(presentationLink(before, slides, 0), slides)).toBe(0);
  expect(linkedSlide(presentationLink(before, slides, 1), slides)).toBe(1);
  for (const suffix of [
    "",
    "?slide=0",
    "?slide=100",
    "?slide=1.5",
    "?slide=1#%",
  ]) {
    expect(linkedSlide(before + suffix, slides)).toBeNull();
  }
});
