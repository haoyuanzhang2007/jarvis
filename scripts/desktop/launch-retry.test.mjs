import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { afterEach, expect, it, vi } from "vitest";

const script = readFileSync(new URL("../../src-tauri/dist/index.js", import.meta.url), "utf8");

async function boot(pathname, ready = true) {
  vi.useFakeTimers();
  const nodes = new Map();
  const get = id => {
    if (!nodes.has(id)) nodes.set(id, Object.assign(new EventTarget(), {
      dataset: {}, value: "", style: { setProperty() {} }, setAttribute() {},
      querySelector: get, focus: vi.fn(), click() { this.dispatchEvent(new Event("click")); },
    }));
    return nodes.get(id);
  };
  const info = { ready, theme: "dark", api_base: "http://127.0.0.1:31234", launch_stage: "failed" };
  const invoke = vi.fn(async name => name === "desktop_info" ? info : 1);
  const replace = vi.fn();
  const stop = vi.fn();
  let notify;
  const window = Object.assign(new EventTarget(), {
    stop,
    __TAURI_INTERNALS__: { invoke, transformCallback(handler) { notify = handler; return 1; } },
  });
  runInNewContext(script, {
    window, document: { documentElement: get("root"), getElementById: get },
    navigator: { language: "en" }, location: { pathname, replace },
    setTimeout, clearTimeout, URL, requestAnimationFrame: () => {},
  });
  await vi.advanceTimersByTimeAsync(0);
  return { get, window, info, invoke, replace, stop, notify };
}

afterEach(() => vi.useRealTimers());

it.each(["/index.html", "/api/desktop/launch/index.html"])(
  "keeps recovery reachable while %s waits for the workspace", async path => {
    const { get, window, info, invoke, replace, stop, notify } = await boot(path);
    expect(get("jarvis-launch").dataset.step).toBe("4");
    expect(replace).toHaveBeenCalledTimes(1);
    notify({ payload: { kind: "ready" } });
    await vi.advanceTimersByTimeAsync(7999);
    expect(get("trouble").hidden).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(get("trouble").hidden).toBe(false);
    expect(replace).toHaveBeenCalledTimes(1);
    get("trouble").click();
    expect(get("retry").focus).toHaveBeenCalledOnce();
    info.api_base = "http://127.0.0.1:31235";
    get("retry").click();
    await vi.advanceTimersByTimeAsync(0);
    expect(stop).toHaveBeenCalledOnce();
    expect(invoke).not.toHaveBeenCalledWith("restart_server", undefined);
    expect(replace).toHaveBeenCalledTimes(2);
    expect(replace).toHaveBeenLastCalledWith(info.api_base + "/?theme=dark#jarvis-launch");
    window.dispatchEvent(new Event("pagehide"));
    await vi.advanceTimersByTimeAsync(8000);
    expect(get("trouble").hidden).toBe(true);
  },
);

it("checks the destination again when the user retries", async () => {
  const { get, info, replace } = await boot("/index.html");
  await vi.advanceTimersByTimeAsync(8000);
  get("trouble").click();
  info.api_base = "https://example.invalid";
  get("retry").click();
  await vi.advanceTimersByTimeAsync(0);
  expect(replace).toHaveBeenCalledTimes(1);
  expect(get("recovery").hidden).toBe(false);
  expect(get("detail").textContent).toContain("Invalid local server address");
});

it("still restarts a failed sidecar before navigation", async () => {
  const { get, invoke, stop } = await boot("/index.html", false);
  expect(get("recovery").hidden).toBe(false);
  get("retry").click();
  await vi.advanceTimersByTimeAsync(0);
  expect(stop).not.toHaveBeenCalled();
  expect(invoke).toHaveBeenCalledWith("restart_server", undefined);
});
