/**
 * A fixed scrollTop can point at a very different paragraph after a sidebar
 * changes line wrapping. Remember a visible block and its measured distance
 * from the scrollport. Only correct the residual movement on a width change
 * (some browsers have already applied native scroll anchoring).
 */
export function trackReadingPosition(main: HTMLElement, body: HTMLElement) {
  let anchor: { node: Element; offset: number } | undefined;
  let settled: ReturnType<typeof setTimeout> | undefined;
  let sampledTop = 0;
  const owner = body.ownerDocument;
  let lastWidth = 0;

  function capture() {
    anchor = undefined;
    sampledTop = main.scrollTop;
    if (sampledTop <= 0 || !body.isConnected) return;
    const viewport = main.getBoundingClientRect();
    const box = body.getBoundingClientRect();
    const y = viewport.top + Math.min(160, viewport.height / 4);
    if (box.width <= 0 || y < box.top || y >= box.bottom) return;
    const hit = owner.elementFromPoint(box.left + box.width / 2, y);
    let node = hit?.closest("p, li, pre, blockquote, h1, h2, h3, h4, tr");
    if (!node || !body.contains(node)) {
      // The line may be under a floating menu or in a gap between blocks.
      // Inspect only the logarithmic set of siblings around the reading line.
      const blocks = body.children;
      let lo = 0;
      let hi = blocks.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (blocks[mid].getBoundingClientRect().bottom < y) lo = mid + 1;
        else hi = mid;
      }
      node = blocks.item(lo);
    }
    // WebKit truncates fractional scroll positions. Keep both ends of the
    // measurement on the same pixel grid so resizing back and forth cannot
    // accumulate a pixel of drift on every round trip.
    if (node) anchor = { node, offset: Math.round(node.getBoundingClientRect().top - viewport.top) };
  }

  // The anchor is for a future width change. Hit-testing through a long
  // editable document on every wheel frame makes WebKit do layout work
  // while it is handling input. Sample once after the burst, or just before
  // a click/shortcut that might open a sidebar or resize the document.
  function flush() {
    if (settled === undefined) return;
    clearTimeout(settled);
    // Leave pending true until ResizeObserver reconciles a new width.
    if (body.clientWidth !== lastWidth) return;
    settled = undefined;
    capture();
  }

  function onScroll() {
    // Our own correction fires a scroll event after capture(). Treating
    // that as user input would discard the anchor on the next resize when
    // the browser has already changed scrollTop to rewrap the document.
    // Only check geometry at the start of a burst.
    if (settled === undefined &&
        (main.scrollTop === sampledTop || body.clientWidth !== lastWidth)) return;
    clearTimeout(settled);
    settled = setTimeout(flush, 100);
  }

  function onResize() {
    const width = body.clientWidth;
    if (!width) return;
    // While scrolling, late-loading visuals may resize the page without
    // changing its width. Defer that capture too. If a resize raced a wheel
    // event, never jump back to a paragraph the reader has already left.
    const pending = settled !== undefined;
    if (pending && width === lastWidth) return;
    clearTimeout(settled);
    settled = undefined;
    const top = main.scrollTop;
    if (lastWidth && lastWidth !== width && top > 0 && (!pending || top === sampledTop) &&
        anchor && body.contains(anchor.node)) {
      const offset = anchor.node.getBoundingClientRect().top - main.getBoundingClientRect().top;
      const delta = Math.round(offset) - anchor.offset;
      if (delta) main.scrollTop += delta;
    }
    lastWidth = width;
    capture();
  }

  main.addEventListener("scroll", onScroll, { passive: true });
  owner.addEventListener("pointerdown", flush, true);
  owner.addEventListener("keydown", flush, true);
  return {
    onResize,
    destroy() {
      clearTimeout(settled);
      settled = undefined;
      owner.removeEventListener("pointerdown", flush, true);
      owner.removeEventListener("keydown", flush, true);
      main.removeEventListener("scroll", onScroll);
    },
  };
}
