import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { JarvisLaunchFlag } from "./jarvis-launch-flag";

it("sends the request nonce and hydrates the same script with the hidden attribute", () => {
  const render = () => renderToStaticMarkup(createElement(JarvisLaunchFlag, { nonce: "test-only" }));
  const html = render();
  expect(html).toContain('<script nonce="test-only">');
  expect(html).toContain("if(location.hash==='#jarvis-launch')");
  expect(html).toContain("root.dataset.jarvisLaunch='1'");
  try {
    vi.stubGlobal("window", {});
    expect(render()).toBe(html.replace('nonce="test-only"', 'nonce=""'));
  } finally {
    vi.unstubAllGlobals();
  }
});
