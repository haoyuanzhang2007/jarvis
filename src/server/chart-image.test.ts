import { describe, expect, it } from "vitest";
import { validChartImage, chartFileName, MAX_CHART_BYTES } from "./chart-image";
import { chartDomain, chartPath, ellipsize, ringArc } from "@/lib/chart-geometry";

describe("downloadable charts", () => {
  it("accepts inert shapes and rejects external references and arbitrary documents", () => {
    const okay = (s:string) => validChartImage(Buffer.from(s),"svg");
    expect(okay('<svg xmlns="http://www.w3.org/2000/svg"><g><rect x="1" y="1"/><text>7</text></g></svg>')).toBe(true);
    expect(okay('<svg xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="shade"><stop offset="0%"/></linearGradient></defs><path d="M 0 3" fill="url(#shade)"/></svg>')).toBe(true);
    for (const value of ['<iframe/>','<text onclick="bad()">text</text>','<rect style="opacity:0" />','<script>test</script>',
      '<path fill="url(https://example.invalid/a)"/>','<rect href="data:text/html,abc"/>','<image/>',
      '<text>'+ "a".repeat(MAX_CHART_BYTES) + '</text>']) expect(okay('<svg width="30">'+value+'</svg>')).toBe(false);
    expect(validChartImage(Buffer.from("arbitrary text"),"png")).toBe(false);
  });
  it("never uses the chart title as a path", () => {
    expect(chartFileName("../../报告\\n/1","svg")).toBe("Chart-报告n1.svg");
    expect(chartFileName("..","png")).toBe("Chart-Jarvis.png");
  });
  it("keeps a signed zero axis and a single full circle", () => {
    const domain=chartDomain([-20,0,1]);
    expect(domain.marks).toContain(0);
    expect(domain.ratio(-12)).toBeLessThan(domain.ratio(0));
    expect(domain.ratio(1)).toBeLessThanOrEqual(1);
    expect(chartDomain([null,0]).hi).toBeGreaterThan(0);
    expect(ringArc(0,1,100,50).match(/ A /g)).toHaveLength(4);
    expect(ringArc(.4,.4,100,50)).toBe("");
    expect(chartPath([{x:2,y:4},{x:4,y:0}],true)).toBe("M 2 4 C 3 4 3 0 4 0");
    expect(ellipsize("你好 world",30)).toBe("你…");
  });
});
