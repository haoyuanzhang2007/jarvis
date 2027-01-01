import { describe, expect, it } from "vitest";
import { crossedDragThreshold, onBlockPress, type DragPoint } from "./block-pointer";
import { edgeScroll, intersectingRows } from "./block-marquee";

describe("marquee and drag geometry", () => {
  it("does not select a neighbour for merely touching its edge or entering a gap", () => {
    const rows = Array.from({ length: 4000 }, (_, i) => ({ top: 50 * i, bottom: 50 * i + 30 }));
    for (const [top, bottom] of [
      [-75, -2],
      [-150, 0],
      [0, 30],
      [0, 50],
      [30, 50],
      [30, 51],
      [100, 200000],
      [12349, 12651],
      [200001, 200002],
    ]) {
      const [from, to] = intersectingRows(rows, top, bottom);
      expect(rows.slice(from, to)).toEqual(rows.filter((r) => r.top < bottom && r.bottom > top));
    }
  });
  it("scrolls by elapsed time and stops outside the pane, even after a long frame", () => {
    function run(hz: number) {
      const el = {
        scrollTop: 0,
        getBoundingClientRect: () => ({ left: 25, right: 900, top: 50, bottom: 850 }),
      } as HTMLElement;
      const scroll = edgeScroll(el);
      for (let frame = 0; frame <= hz; frame++) scroll(45, 846, (frame * 1000) / hz);
      const travelled = el.scrollTop;
      expect(scroll(24, 12, 1100)).toBe(false);
      expect(scroll(102, 500, 1200)).toBe(false);
      expect(el.scrollTop).toBe(travelled);
      scroll(202, 50, 1300);
      scroll(202, 50, 3600);
      expect(travelled - el.scrollTop).toBe(54);
      return travelled;
    }
    expect(run(60)).toBeCloseTo(run(120));
  });
});

describe("mouse release before a WebKit move or press", () => {
  const point = { pointerId: 1, clientX: 100, clientY: 50, altKey: false };
  const prepare = () => {
    const host = new EventTarget() as HTMLElement;
    const events: (DragPoint | undefined)[] = [];
    const dispose = onBlockPress(host, (_, early) => events.push(early));
    function emit(type: string, timeStamp: number, changes: Partial<PointerEvent> = {}) {
      const event = new Event(type);
      Object.defineProperty(event, "timeStamp", { value: timeStamp });
      Object.assign(event, point, { pointerType: "mouse", button: 0, buttons: 0, isPrimary: true }, changes);
      host.dispatchEvent(event);
    }
    return { events, dispose, emit };
  };
  it("tests the same four-pixel radius on movement and release", () => {
    expect(crossedDragThreshold(point, { ...point, clientX: 103, clientY: 52 })).toBe(false);
    expect(crossedDragThreshold(point, { ...point, clientY: 46 })).toBe(true);
  });
  it("uses the unmatched release at most once, including a same-timestamp press", () => {
    const { events, emit, dispose } = prepare();
    emit("pointerup", 44, { clientY: 180, altKey: true });
    emit("pointerdown", 44);
    emit("pointerdown", 44);
    emit("pointerup", 44);
    emit("pointerdown", 44);
    dispose();
    emit("pointerdown", 99);
    expect(events).toEqual([{ ...point, clientY: 180, altKey: true, timeStamp: 44 }, undefined, undefined]);
  });
  it("ignores old, cancelled, different or still pressed pointers", () => {
    for (const changed of [
      { pointerType: "pen" }, { pointerType: "touch" }, { pointerId: 99 },
      { isPrimary: false }, { button: 2 }, { buttons: 1 },
    ]) {
      const { events, emit } = prepare();
      emit("pointerup", 50, changed);
      emit("pointerdown", 50);
      expect(events).toEqual([undefined]);
    }
    for (const test of ["older", "held", "cancelled"]) {
      const { events, emit } = prepare();
      emit("pointerup", 50);
      if (test === "cancelled") emit("pointercancel", 50);
      emit("pointerdown", test === "older" ? 51 : 50, { buttons: test === "held" ? 1 : 0 });
      expect(events).toEqual([undefined]);
    }
  });
});
