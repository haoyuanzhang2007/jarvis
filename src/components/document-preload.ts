/**
 * An implicit viewport observer clips entries at nested scroll containers
 * before applying rootMargin. Use the actual document viewport, including
 * the second document pane and the independently scrolling record drawer.
 */
export function documentViewport(node: Element) {
  return node.closest(".db-peek, .workspace-main");
}

type Load = () => void | Promise<void>;
type Block = { node: Element; load: Load };
type Watch = (block: Block) => () => void;
const viewports = new WeakMap<Element, Watch>();

function createQueue(root: Element) {
  // The document panes occupy the window height minus their toolbars.
  // Use window height once, without forcing layout for each mounted block.
  const margin = Math.min(3600, Math.max(1400, Math.round(window.innerHeight * 2.5)));
  const waiting = new Map<Element, Block>();
  const visible = new Set<Block>();
  const nearby = new Map<Block, number>();
  const active = new Set<Block>();
  let frame: number | undefined;

  const screen = new IntersectionObserver(entries => {
    for (const entry of entries) {
      const block = waiting.get(entry.target);
      if (!block) continue;
      if (entry.isIntersecting) visible.add(block);
      else visible.delete(block);
    }
    runVisible();
  }, { root });

  const buffer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      const block = waiting.get(entry.target);
      if (!block) continue;
      if (!entry.isIntersecting) {
        nearby.delete(block);
        continue;
      }
      // Prefer the nearest blocks on either side of a large scroll jump.
      // The entry already contains the expanded viewport and layout.
      const bounds = entry.rootBounds;
      const rect = entry.boundingClientRect;
      const distance = bounds
        ? Math.max(0, bounds.top + margin - rect.bottom, rect.top - bounds.bottom + margin)
        : 0;
      nearby.set(block, distance);
    }
    schedule();
  }, { root, rootMargin: margin + "px 0px" });

  function forget(block: Block) {
    if (waiting.get(block.node) !== block) return;
    waiting.delete(block.node);
    visible.delete(block);
    nearby.delete(block);
    screen.unobserve(block.node);
    buffer.unobserve(block.node);
    if (!nearby.size && frame !== undefined) {
      cancelAnimationFrame(frame);
      frame = undefined;
    }
  }

  function release() {
    if (waiting.size || active.size || viewports.get(root) !== watch) return;
    screen.disconnect();
    buffer.disconnect();
    viewports.delete(root);
  }

  function finish(block: Block) {
    if (active.delete(block)) runVisible();
    release();
  }

  async function start(block: Block) {
    active.add(block);
    forget(block);
    try {
      // Loaders own error reporting and abort their work on unmount.
      await block.load();
    } finally {
      finish(block);
    }
  }

  function runVisible() {
    for (const block of visible) {
      if (active.size >= 4) break;
      void start(block);
    }
    schedule();
  }

  function schedule() {
    // Reserve two async slots for a jump to a new part of the document.
    // Admit at most one speculative mount per frame, even for cached code.
    if (frame !== undefined || !nearby.size || active.size >= 2) return;
    frame = requestAnimationFrame(() => {
      frame = undefined;
      if (active.size >= 2) return;
      let next: Block | undefined;
      let best = Infinity;
      nearby.forEach((distance, block) => {
        if (distance < best) {
          best = distance;
          next = block;
        }
      });
      if (next) void start(next);
      schedule();
    });
  }

  function watch(block: Block) {
    waiting.set(block.node, block);
    screen.observe(block.node);
    buffer.observe(block.node);
    return () => {
      forget(block);
      // Unmounting a document tears down all its blocks in one commit.
      // Drain after cleanup so it never launches another outgoing read.
      if (active.has(block)) queueMicrotask(() => finish(block));
      else release();
    };
  }
  return watch;
}

/** Run once per mount. Outside a document keep the original viewport policy. */
export function preloadDocumentBlock(node: Element, load: Load, fallbackMargin: string) {
  if (typeof IntersectionObserver === "undefined") {
    void load();
    return () => {};
  }
  const root = documentViewport(node);
  if (root) {
    let watch = viewports.get(root);
    if (!watch) {
      watch = createQueue(root);
      viewports.set(root, watch);
    }
    return watch({ node, load });
  }
  let stopped = false;
  const stop = () => {
    stopped = true;
    observer.disconnect();
  };
  const observer = new IntersectionObserver(entries => {
    if (stopped || !entries.some(entry => entry.isIntersecting)) return;
    stop();
    void load();
  }, { rootMargin: fallbackMargin });
  observer.observe(node);
  return stop;
}
