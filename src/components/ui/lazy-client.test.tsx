import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { lazyClient } from "./lazy-client";

describe("lazy client features", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("renders only the server placeholder without pulling the client module or its props", async () => {
    function Participant({ name }: { name: string }) {
      return <span>{name}</span>;
    }
    const load = vi.fn(async () => Participant);
    const Panel = lazyClient(load, () => <div>Loading</div>);
    expect(renderToStaticMarkup(<Panel name="private" />)).toBe(
      "<div>Loading</div>",
    );
    expect(load).not.toHaveBeenCalled();
    await Panel.preload();
    expect(renderToStaticMarkup(<Panel name="other" />)).toBe(
      "<div>Loading</div>",
    );
  });

  it("merges concurrent intents and keeps a successfully loaded module warm", async () => {
    const load = vi.fn(async () => () => null);
    const Panel = lazyClient(load);
    expect(await Promise.all([Panel.preload(), Panel.preload(), Panel.preload()])).toEqual([true, true, true]);
    expect(await Panel.preload()).toBe(true);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("allows a retry after a speculative load failed", async () => {
    const load = vi
      .fn(async () => () => null)
      .mockRejectedValueOnce(new Error("offline"));
    const Panel = lazyClient(load);
    expect(await Panel.preload()).toBe(false);
    expect(await Panel.preload()).toBe(true);
    expect(load).toHaveBeenCalledTimes(2);
    expect(renderToStaticMarkup(<Panel />)).toBe("");
  });

  it("holds an interrupted editor chunk through unload and retries once on return", async () => {
    vi.stubGlobal("window", new EventTarget());
    const first = Promise.withResolvers<() => null>();
    const load = vi.fn(async () => () => null).mockImplementationOnce(() => first.promise);
    const Panel = lazyClient(load);
    const result = Panel.preload();
    await Promise.resolve();
    window.dispatchEvent(new Event("beforeunload"));
    first.reject(new Error("Failed to load chunk /_next/static/chunks/mention-menu.js"));
    window.dispatchEvent(new Event("pagehide"));
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(load).toHaveBeenCalledOnce();
    expect(Panel.preload()).toBe(result);
    window.dispatchEvent(new Event("pageshow"));
    window.dispatchEvent(new Event("focus"));
    expect(await result).toBe(true);
    expect(await Panel.preload()).toBe(true);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("does not defer a real component exception or an ordinary network failure", async () => {
    vi.stubGlobal("window", new EventTarget());
    const render = vi.fn(async () => {
      window.dispatchEvent(new Event("beforeunload"));
      throw new Error("invalid render");
    });
    expect(await lazyClient(render).preload()).toBe(false);
    window.dispatchEvent(new Event("pageshow"));
    expect(render).toHaveBeenCalledOnce();
    const unavailable = vi.fn(async () => { throw new Error("Failed to load chunk toolbar"); });
    expect(await lazyClient(unavailable).preload()).toBe(false);
    expect(unavailable).toHaveBeenCalledOnce();
  });
});
