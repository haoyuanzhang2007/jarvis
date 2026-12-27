import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  registerTransferEditor,
  notifyPageEdits,
  syncAgentPages,
  type LiveDocument,
} from "./live-pages";

const read = vi.hoisted(() =>
  vi.fn(async (id: string) => ({
    id,
    editable: true,
    content: {
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "Updated" }] },
      ],
    },
  })),
);
vi.mock("@/server/actions/pages", () => ({ getPageContentAction: read }));
vi.mock("@/lib/actions-client", () => ({
  safeAction: async (act: () => Promise<unknown>) => ({
    ok: true,
    value: await act(),
  }),
}));

class Port {
  static opened = new Set<Port>();
  onmessage?: (event: { data: unknown }) => void;
  constructor(readonly name: string) {
    Port.opened.add(this);
  }
  close() {
    Port.opened.delete(this);
  }
  postMessage(data: unknown) {
    for (const dest of Port.opened)
      if (dest !== this && this.name === dest.name) dest.onmessage?.({ data });
  }
}
function document() {
  return {
    editor: { isDestroyed: false } as LiveDocument["editor"],
    flush: async () => true,
    saved: () => '{"type":"doc","content":[]}',
    pending: vi.fn(() => false),
    apply: vi.fn(),
  };
}
const unregister: Array<() => void> = [];
beforeEach(() => {
  vi.stubGlobal("BroadcastChannel", Port);
  read.mockClear();
});
afterEach(() => {
  for (const fn of unregister.splice(0)) fn();
  Port.opened.clear();
  vi.unstubAllGlobals();
});
describe("live page sync", () => {
  it("announces local commits to peers without fetching them back into this window", async () => {
    const page = document(),
      second = document();
    unregister.push(
      registerTransferEditor("a", page),
      registerTransferEditor("b", second),
    );
    const peer = new Port("latent:edited-page");
    peer.onmessage = vi.fn();
    notifyPageEdits(["a", "b"]);
    expect(peer.onmessage).toHaveBeenCalledWith({ data: ["a", "b"] });
    expect(page.pending).not.toHaveBeenCalled();
    expect(second.pending).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
    peer.postMessage(["b", "b", null, "other"]);
    await vi.waitFor(() => expect(second.apply).toHaveBeenCalledOnce());
    expect(read).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledWith("b");
    expect(page.apply).not.toHaveBeenCalled();
    unregister.shift()?.();
    second.pending.mockReturnValue(true);
    peer.postMessage(["b"]);
    expect(second.pending).toHaveReturnedWith(true);
    expect(read).toHaveBeenCalledOnce();
    unregister.shift()?.();
    expect(Port.opened.size).toBe(1);
  });
  it("refreshes the local editor exactly once for an external agent write", async () => {
    const page = document();
    unregister.push(registerTransferEditor("a", page));
    expect(await syncAgentPages(["a", "a"])).toBe(true);
    expect(read).toHaveBeenCalledOnce();
    expect(page.apply).toHaveBeenCalledOnce();
    expect(page.apply.mock.calls[0][1]).toBe("agent");
  });
  it("permits local edits even if a WebView rejects channel creation", () => {
    vi.stubGlobal(
      "BroadcastChannel",
      class {
        constructor() {
          throw new Error("Disabled");
        }
      },
    );
    const page = document();
    unregister.push(registerTransferEditor("a", page));
    expect(() => notifyPageEdits(["a"])).not.toThrow();
    expect(read).not.toHaveBeenCalled();
  });
});
