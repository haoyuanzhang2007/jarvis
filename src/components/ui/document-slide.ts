// A translated 850-paragraph editor can create a 48,000px compositing
// layer in WebKit. Paint the visible rows plus an overscan margin only during
// the slide. Keep the window aligned even when the editor restores the
// reading position before the browser dispatches its next scroll event.
function viewportClip(box: DOMRect, body: DOMRect) {
  const top = Math.floor(box.top - body.top);
  return `inset(${top - 256}px -400px calc(100% - ${top + box.height + 256}px) -128px)`;
}

export function slideGeometry(stage: Element | null, panel: number) {
  const page = stage?.querySelector("main");
  const box = page?.getBoundingClientRect();
  const column = page?.querySelector<HTMLElement>(".document-root > .document-column");
  const body = column?.getBoundingClientRect();
  const paint = box && body && page && column && body.height > box.height * 3
    ? { column, page, clip: viewportClip(box, body) }
    : null;
  return { width: box?.width ?? 0, top: box?.top ?? 0, panel, paint };
}

export function slideGutter(width: number) {
  return width <= 530 ? "24px" : width <= 780 ? "54px" : "";
}

export function clipDocumentSlide(paint: NonNullable<ReturnType<typeof slideGeometry>["paint"]>) {
  const { page, column, clip } = paint;
  let current = clip;
  const update = () => {
    const next = viewportClip(page.getBoundingClientRect(), column.getBoundingClientRect());
    if (current === next) return;
    current = next;
    column.style.setProperty("--discussion-paint", next);
  };
  column.style.setProperty("--discussion-paint", clip);
  const observer = new ResizeObserver(update);
  observer.observe(page);
  observer.observe(column);
  page.addEventListener("scroll", update, { passive: true });
  return () => {
    observer.disconnect();
    page.removeEventListener("scroll", update);
    column.style.removeProperty("--discussion-paint");
  };
}
