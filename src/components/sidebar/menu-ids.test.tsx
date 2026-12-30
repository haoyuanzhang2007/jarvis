import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { BUILT_IN_TABS } from "@/lib/sidebar-tabs";
import { TooltipProvider } from "@/components/ui/tooltip";
import { SidebarTabStrip } from "./tab-strip";
import { SidebarItemOptions } from "./item-options";

const home = BUILT_IN_TABS[0];
const sidebar = {
  workspace: { slug: "demo" },
  layout: { tabs: [home] },
  tab: home, locale: "en", presets: [], sample: { tab: { ...home } },
};
vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));
vi.mock("./sidebar-context", () => ({ useSidebarEditor: () => sidebar }));
vi.mock("./tab-content", () => ({
  ICONS: { home: () => null },
  tabName: (item: { name: string }) => item.name,
}));

it("keeps sidebar menu anchors independent of the streamed tree position", () => {
  const panel = <>
    <SidebarTabStrip onHome={() => {}} />
    <SidebarItemOptions id="private" name="Pages" />
  </>;
  for (const tree of [panel, <div key="moved"><span />{panel}</div>]) {
    const html = renderToStaticMarkup(<TooltipProvider>{tree}</TooltipProvider>);
    expect(html).toContain('id="sidebar-menu-anchor-home"');
    expect(html).toContain('id="sidebar-item-panel-home-private"');
  }
});

it("distinguishes a draft section from the same section in the live sidebar", () => {
  const html = renderToStaticMarkup(<>
    <SidebarItemOptions id="private" name="Pages" />
    <SidebarItemOptions id="private" name="Pages" source={sidebar.sample.tab} />
    <SidebarItemOptions id="private" name="Pages" source={home} editing />
  </>);
  expect(html).toContain('id="sidebar-item-preview-home-private"');
  expect(html).toContain('id="sidebar-item-edit-home-private"');
  expect(html.match(/id="sidebar-item-panel-home-private"/g)).toHaveLength(1);
});
