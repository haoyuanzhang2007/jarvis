import { afterEach, describe, expect, it, vi } from "vitest";
import { followGrip, watchRowGrip } from "./grip-motion";

const at = { x: 350, y: 80 };
const icon = (reduced = false) => {
  vi.stubGlobal("matchMedia", () => ({ matches: reduced }));
  const cancel = vi.fn(), keep = vi.fn(), animate = vi.fn();
  const ink = {
    animate,
    getAnimations: () => [{ id: "editor-grip-travel", cancel }, { id: "fade", cancel: keep }],
  } as unknown as Element;
  return { ink, animate, cancel, keep };
};

describe("editor grip motion", () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  it("cancels only the previous travel and follows a nearby row in full", () => {
    const { ink, animate, cancel, keep } = icon();
    followGrip(ink, at, { x: 350, y: 104 });
    expect(cancel).toHaveBeenCalledOnce();
    expect(keep).not.toHaveBeenCalled();
    expect(animate.mock.calls[0][0]).toEqual([
      { transform: "translate(0px, -24px)" },
      { transform: "translate(0, 0)" },
    ]);
  });
  it("does not sweep across the entire page when skipping columns", () => {
    const { ink, animate } = icon();
    followGrip(ink, at, { x: 750, y: 80 });
    expect(animate.mock.calls[0][0][0].transform).toBe("translate(-32px, 0px)");
  });
  it("does no animation work for rounding noise or missing positions", () => {
    const { ink, animate, cancel } = icon();
    followGrip(ink, at, { x: 350.2, y: 80.25 });
    followGrip(ink, at, { x: NaN, y: 100 });
    expect(cancel).not.toHaveBeenCalled();
    expect(animate).not.toHaveBeenCalled();
  });
  it("observes a portal before Tiptap assigns the class and forgets a hidden origin", () => {
    const { ink, animate } = icon();
    let update = () => {};
    const disconnect = vi.fn();
    vi.stubGlobal("MutationObserver", class {
      constructor(callback: () => void) { update = callback; }
      disconnect = disconnect;
      observe() {}
    });
    const handle = { className: "", style: { top: "34px", left: "50px", visibility: "" }, dataset: {} };
    const chrome = { parentElement: handle, querySelectorAll: () => [ink] } as unknown as HTMLElement;
    const stop = watchRowGrip(chrome);
    handle.className = "drag-handle";
    update();
    handle.style.top = "66px";
    update();
    expect(animate).toHaveBeenCalledOnce();
    handle.style.visibility = "hidden";
    update();
    handle.style.visibility = "";
    handle.style.top = "217px";
    update();
    expect(animate).toHaveBeenCalledOnce();
    stop?.();
    expect(disconnect).toHaveBeenCalledOnce();
  });
  it("settles immediately if reduced motion is turned on during travel", () => {
    const { ink, animate, cancel } = icon(true);
    followGrip(ink, at, { x: 374, y: 80 });
    expect(cancel).toHaveBeenCalledOnce();
    expect(animate).not.toHaveBeenCalled();
  });
});
