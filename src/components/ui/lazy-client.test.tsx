import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { lazyClient } from "./lazy-client";

describe("lazy client features", () => {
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
});
