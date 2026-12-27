import { afterEach, describe, expect, it, vi } from "vitest";
import { trackReadingPosition } from "./reading-position";

function reader() {
  vi.useFakeTimers();
  const main = Object.assign(new EventTarget(), {
    scrollTop: 800,
    getBoundingClientRect: () => ({ top: 40, height: 800 }),
  });
  const blocks = Array.from({ length: 2048 }, (_, i) => ({
    offset: i * 50,
    getBoundingClientRect() {
      const top = 40 + this.offset - main.scrollTop;
      return { top, bottom: top + 50 };
    },
  }));
  const hit = vi.fn((): object | null => ({ closest: () => blocks[19] }));
  const owner = Object.assign(new EventTarget(), { elementFromPoint: hit });
  const body = {
    ownerDocument: owner,
    clientWidth: 704,
    isConnected: true,
    getBoundingClientRect: () => ({ left: 200, top: -760, width: 704, bottom: 90000 }),
    children: Object.assign(blocks, { item: (i: number) => blocks[i] }),
    contains: (element: typeof blocks[number]) => blocks.includes(element),
  };
  const position = trackReadingPosition(main as unknown as HTMLElement, body as unknown as HTMLElement);
  const flush = () => vi.advanceTimersByTime(120);
  const resize = (width: number) => {
    body.clientWidth = width;
    position.onResize();
  };
  return { main, body, hit, blocks, flush, resize, destroy: position.destroy };
}

afterEach(() => { vi.useRealTimers(); });

describe("maintaining the reading position during a layout change", () => {
  it("compensates only for movement left over after native anchoring", () => {
    const { blocks, main, resize } = reader();
    resize(704);
    blocks[19].offset += 380;
    main.scrollTop += 260;
    resize(530);
    expect(main.scrollTop).toBe(1180);
    blocks[19].offset -= 380;
    main.scrollTop -= 380;
    resize(704);
    expect(main.scrollTop).toBe(800);
  });

  it("keeps the paragraph during rapid resizes with partial native anchoring", () => {
    const { main, body, blocks, hit, resize, flush } = reader();
    resize(704);
    for (let i = 0; i < 3; i++) {
      blocks[19].offset += 380;
      main.scrollTop += 260;
      body.clientWidth = 530;
      // Native scroll anchoring can notify us before ResizeObserver runs.
      main.dispatchEvent(new Event("scroll"));
      resize(530);
      expect(main.scrollTop).toBe(1180);
      // The follow-up scroll is our own compensation. A second resize
      // arrives before the debounce timer would have expired.
      main.dispatchEvent(new Event("scroll"));
      blocks[19].offset -= 380;
      main.scrollTop -= 320;
      resize(704);
      expect(main.scrollTop).toBe(800);
      main.dispatchEvent(new Event("scroll"));
    }
    flush();
    expect(hit).toHaveBeenCalledTimes(7);
  });

  it("does not accumulate fractional scroll truncation across window drags", () => {
    const { blocks, main, resize, flush } = reader();
    let position = main.scrollTop;
    Object.defineProperty(main, "scrollTop", {
      get: () => position,
      set: (value: number) => { position = Math.trunc(value); },
    });
    resize(704);
    for (let i = 0; i < 12; i++) {
      blocks[19].offset += 450.75;
      resize(460);
      main.dispatchEvent(new Event("scroll"));
      flush();
      blocks[19].offset -= 450.75;
      resize(704);
      main.dispatchEvent(new Event("scroll"));
      flush();
    }
    expect(main.scrollTop).toBe(800);
  });

  it("does not replace the anchor on the scroll frame preceding ResizeObserver", () => {
    const { main, body, flush, blocks, hit, resize } = reader();
    resize(704);
    body.clientWidth = 540;
    hit.mockReturnValue(null);
    blocks[19].offset += 900;
    main.dispatchEvent(new Event("scroll"));
    flush();
    expect(hit).toHaveBeenCalledTimes(1);
    resize(540);
    expect(main.scrollTop).toBe(1700);
  });

  it("finds the nearest block behind a menu and follows deliberate scrolling", () => {
    const { hit, blocks, main, resize, flush } = reader();
    hit.mockReturnValue(null);
    resize(704);
    main.scrollTop = 900;
    main.dispatchEvent(new Event("scroll"));
    main.dispatchEvent(new Event("scroll"));
    flush();
    expect(hit).toHaveBeenCalledTimes(2);
    blocks[21].offset += 40;
    resize(620);
    expect(main.scrollTop).toBe(940);
  });

  it("leaves an explicit jump to the top, edits, and removed blocks alone", () => {
    const { main, blocks, resize } = reader();
    resize(704);
    blocks[19].offset += 100;
    resize(704);
    expect(main.scrollTop).toBe(800);
    main.scrollTop = 0;
    resize(520);
    expect(main.scrollTop).toBe(0);
    main.scrollTop = 800;
    resize(520);
    const [removed] = blocks.splice(19, 1);
    removed.offset += 100;
    resize(704);
    expect(main.scrollTop).toBe(800);
  });

  it("does not hit-test on wheel frames even as charts change height", () => {
    const { main, hit, resize, flush } = reader();
    resize(704);
    for (let i = 0; i < 120; i++) {
      main.scrollTop += 3;
      main.dispatchEvent(new Event("scroll"));
      if (i % 12 === 0) resize(704);
      vi.advanceTimersByTime(16);
    }
    expect(hit).toHaveBeenCalledTimes(1);
    flush();
    expect(hit).toHaveBeenCalledTimes(2);
  });

  it.each(["pointerdown", "keydown"])("samples the final position before a %s layout change", (action) => {
    const { main, body, blocks, hit, resize, flush } = reader();
    resize(704);
    main.scrollTop = 1200;
    hit.mockReturnValue({ closest: () => blocks[27] });
    main.dispatchEvent(new Event("scroll"));
    body.ownerDocument.dispatchEvent(new Event(action));
    expect(hit).toHaveBeenCalledTimes(2);
    blocks[27].offset += 310;
    resize(460);
    flush();
    expect(main.scrollTop).toBe(1510);
    expect(hit).toHaveBeenCalledTimes(3);
  });

  it("does not pull a moving reader back to a stale anchor", () => {
    const { main, blocks, resize, flush } = reader();
    resize(704);
    main.scrollTop = 1650;
    main.dispatchEvent(new Event("scroll"));
    blocks[19].offset += 900;
    resize(460);
    flush();
    expect(main.scrollTop).toBe(1650);
  });

  it("releases listeners and the pending sample on navigation", () => {
    const { main, flush, hit, resize, destroy } = reader();
    resize(704);
    main.dispatchEvent(new Event("scroll"));
    destroy();
    flush();
    main.dispatchEvent(new Event("scroll"));
    flush();
    expect(hit).toHaveBeenCalledTimes(1);
  });
});
