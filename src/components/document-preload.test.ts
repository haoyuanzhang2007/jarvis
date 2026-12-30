import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { documentViewport, preloadDocumentBlock } from "./document-preload";

const observers: Sensor[] = [];
const frames = new Map<number, FrameRequestCallback>();
let frameId = 0;

class Sensor {
  observe = vi.fn();
  unobserve = vi.fn();
  disconnect = vi.fn();
  constructor(readonly callback: IntersectionObserverCallback, readonly options: IntersectionObserverInit) {
    observers.push(this);
  }

  send(...entries: [Element, number | null][]) {
    this.callback(entries.map(([target, top]) => ({
      target,
      isIntersecting: top !== null,
      boundingClientRect: { top, bottom: (top ?? 0) + 100 },
      rootBounds: { top: -2000, bottom: 2800 },
    } as IntersectionObserverEntry)), this as unknown as IntersectionObserver);
  }
}

function frame() {
  const pending = [...frames.values()];
  frames.clear();
  for (const cb of pending) cb(0);
}

function block(root: Element | null) {
  return { closest: vi.fn(() => root) } as unknown as Element;
}

beforeEach(() => {
  observers.length = 0;
  frames.clear();
  vi.stubGlobal("window", { innerHeight: 800 });
  vi.stubGlobal("IntersectionObserver", Sensor);
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    frames.set(++frameId, cb);
    return frameId;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
});

afterEach(() => vi.unstubAllGlobals());

describe("document block preloading", () => {
  it("uses just two observers per document scroll root, including split panes", () => {
    const root = {} as Element;
    const peek = {} as Element;
    const nodes = Array.from({ length: 500 }, () => block(root));
    const load = vi.fn();
    const stop = nodes.map(node => preloadDocumentBlock(node, load, "320px"));
    expect(documentViewport(nodes[0])).toBe(root);
    expect(nodes[0].closest).toHaveBeenCalledWith(".db-peek, .workspace-main");
    expect(observers).toHaveLength(2);
    expect(observers[0].options).toEqual({ root });
    expect(observers[1].options).toEqual({ root, rootMargin: "2000px 0px" });
    const closePeek = preloadDocumentBlock(block(peek), load, "320px");
    expect(observers).toHaveLength(4);
    expect(observers[2].options.root).toBe(peek);
    closePeek();
    expect(observers[2].disconnect).toHaveBeenCalledOnce();
    expect(observers[0].disconnect).not.toHaveBeenCalled();
    stop.forEach(cancel => cancel());
    expect(observers[0].disconnect).toHaveBeenCalledOnce();
    expect(observers[1].disconnect).toHaveBeenCalledOnce();
    expect(load).not.toHaveBeenCalled();
  });

  it("runs visible work immediately, then one nearby mount per frame, nearest first", async () => {
    const root = {} as Element;
    const [far, near, above, current] = Array.from({ length: 4 }, () => block(root));
    const order: Element[] = [];
    for (const node of [far, near, above, current]) {
      preloadDocumentBlock(node, () => { order.push(node); }, "500px");
    }
    const [screen, buffer] = observers;
    buffer.send([far, 2350], [near, 1470], [above, -300], [current, 20]);
    expect(order).toHaveLength(0);
    screen.send([current, 20]);
    expect(order).toEqual([current]);
    await Promise.resolve();
    frame();
    expect(order).toEqual([current, above]);
    await Promise.resolve();
    frame();
    expect(order).toEqual([current, above, near]);
    await Promise.resolve();
    frame();
    expect(order).toEqual([current, above, near, far]);
    await Promise.resolve();
    screen.send([near, 60]);
    expect(order).toHaveLength(4);
    expect(frames.size).toBe(0);
    expect(buffer.disconnect).toHaveBeenCalledOnce();
  });

  it("drops stale queued work on a scroll jump and permits it again on return", () => {
    const root = {} as Element;
    const a = block(root), b = block(root);
    const loadA = vi.fn(), loadB = vi.fn();
    const cancel = preloadDocumentBlock(a, loadA, "500px");
    preloadDocumentBlock(b, loadB, "500px");
    const [screen, buffer] = observers;
    buffer.send([a, 1400]);
    buffer.send([a, null], [b, 25]);
    screen.send([b, 25]);
    frame();
    expect(loadB).toHaveBeenCalledOnce();
    expect(loadA).not.toHaveBeenCalled();
    buffer.send([a, 1300]);
    frame();
    expect(loadA).toHaveBeenCalledOnce();
    cancel();
  });

  it("reserves slots for visible reads and drains after asynchronous completion", async () => {
    const root = {} as Element;
    const nodes = Array.from({ length: 6 }, () => block(root));
    const finish: Array<() => void> = [];
    const starts: number[] = [];
    const stop = nodes.map((node, i) => preloadDocumentBlock(node, () => {
      starts.push(i);
      return new Promise<void>(done => finish.push(done));
    }, "260px"));
    const [screen, buffer] = observers;
    buffer.send([nodes[0], 950], [nodes[1], 1100], [nodes[2], 1400]);
    frame();
    frame();
    frame();
    expect(starts).toEqual([0, 1]);
    expect(frames.size).toBe(0);
    screen.send([nodes[3], 20], [nodes[4], 50], [nodes[5], 150]);
    expect(starts).toEqual([0, 1, 3, 4]);
    finish[0]();
    await Promise.resolve();
    expect(starts).toEqual([0, 1, 3, 4, 5]);
    stop.forEach(cancel => cancel());
    await Promise.resolve();
    finish.forEach(done => done());
    frame();
    expect(starts).not.toContain(2);
    expect(screen.disconnect).toHaveBeenCalledOnce();
  });

  it("does not launch queued requests while a document is being torn down", async () => {
    const root = {} as Element;
    const nodes = Array.from({ length: 8 }, () => block(root));
    const load = vi.fn(() => new Promise<void>(() => {}));
    const stop = nodes.map(node => preloadDocumentBlock(node, load, "320px"));
    observers[0].send(...nodes.map((node, i): [Element, number] => [node, i * 40]));
    expect(load).toHaveBeenCalledTimes(4);
    stop.forEach(cancel => cancel());
    await Promise.resolve();
    expect(load).toHaveBeenCalledTimes(4);
    expect(observers[0].disconnect).toHaveBeenCalledOnce();
  });

  it("keeps non-document margins and falls back to direct loads without observers", () => {
    const node = block(null);
    const load = vi.fn();
    const stop = preloadDocumentBlock(node, load, "260px");
    expect(observers[0].options).toEqual({ rootMargin: "260px" });
    stop();
    observers[0].send([node, 40]);
    expect(load).not.toHaveBeenCalled();
    vi.stubGlobal("IntersectionObserver", undefined);
    preloadDocumentBlock(node, load, "260px")();
    expect(load).toHaveBeenCalledOnce();
  });
});
