import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { JarvisLaunch } from "./jarvis-launch";
import { JarvisMark } from "./jarvis-mark";

const render = (props: React.ComponentProps<typeof JarvisMark>) =>
  renderToStaticMarkup(createElement(JarvisMark, props));

describe("Jarvis D portrait", () => {
  it("inherits ink and sizing and stays decorative within a named control", () => {
    const html = render({ className: "size-6" });
    expect(html).toContain('fill="currentColor"');
    expect(html).toContain('class="size-6"');
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain('focusable="false"');
    expect(html).not.toMatch(/<image|<script|data:image/);
  });

  it.each(["idle", "thinking", "tool", "replying", "done"] as const)(
    "keeps the same artwork for %s without remounting the eyes",
    (motion) => {
      const html = render({ motion });
      expect(html).toContain(`data-jarvis="${motion}"`);
      expect(html.match(/data-part="eye"/g)).toHaveLength(2);
      for (const part of ["head", "brow", "monocle", "smile", "bow"]) {
        expect(html).toContain(`data-part="${part}"`);
      }
      expect(html.replace(`data-jarvis="${motion}"`, 'data-jarvis="idle"')).toBe(render({}));
    },
  );

  it("uses the same vector paths for favicon, startup and avatar", () => {
    const paths = (svg: string) => Array.from(svg.matchAll(/ d="([^"]+)"/g), m => m[1]);
    const portrait = paths(render({}));
    expect(portrait.length).toBeGreaterThan(8);
    for (const file of ["src/app/icon.svg", "src-tauri/dist/jarvis.svg", "video/public/jarvis.svg"]) {
      const svg = readFileSync(file, "utf8");
      expect(paths(svg)).toEqual(portrait);
      expect(svg).toContain("<title>Jarvis</title>");
      expect(svg).toContain('fill="#f02e10"');
      expect(svg).not.toMatch(/<image|<script|data:image/);
    }
  });

  it("boots with the same portrait, markup and stage count as the first workspace frame", () => {
    const file = readFileSync("src-tauri/dist/index.html", "utf8");
    const initial = file.split("<!-- desktop:icons -->")[1]?.split("<!-- /desktop:icons -->")[0]?.trim();
    expect(initial).toBe(renderToStaticMarkup(createElement(JarvisLaunch, { shell: true })));
    const workspace = renderToStaticMarkup(createElement(JarvisLaunch, { zh: true }));
    expect(workspace).toContain('data-step="4"');
    expect(workspace).toContain("正在载入工作区");
    expect(workspace).toContain('aria-valuemax="6"');
    expect(workspace).toContain(render({ className: "launch-face", size: 176 }));
    expect(workspace).toContain('class="launch-check"');
    expect(initial).not.toContain('class="launch-check"');
    expect(file).toContain('href="launch.css"');
    expect(file).toContain('src="index.js"');
  });

  it("leaves transparent corners and a visible red tie on the launcher", async () => {
    const { data, info } = await sharp("assets/icon.png").ensureAlpha().raw()
      .toBuffer({ resolveWithObject: true });
    expect(info).toMatchObject({ width: 1024, height: 1024, channels: 4 });
    const pixel = (x: number, y: number) => Array.from(data.subarray(4 * (1024 * y + x), 4 * (1024 * y + x + 1)));
    expect(pixel(0, 0)[3]).toBe(0);
    expect(pixel(512, 230)[0]).toBeLessThan(40);
    expect(pixel(512, 825)).toEqual([240, 46, 16, 255]);
  });

  it("has no tile behind the monochrome menu bar template", async () => {
    const svg = render({ variant: "tray" });
    expect(svg).not.toContain("<rect");
    const alpha = await sharp(Buffer.from(svg)).resize(36, 36).extractChannel("alpha").raw().toBuffer();
    const coverage = alpha.reduce((sum, x) => sum + x, 0) / (255 * 36 * 36);
    expect(coverage).toBeGreaterThan(.18);
    expect(coverage).toBeLessThan(.35);
  });
});
