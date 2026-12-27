import type { Prisma } from "@prisma/client";
import type {ChartKind} from "@/lib/chart-options";
import {isCanvas, newCanvas, type DesktopViewType} from "@/lib/dashboard";
import { prisma } from "@/lib/db";
import { statusOptions } from "@/lib/property-catalog";
import { sourceColumns, type SourcePreset } from "@/lib/database-sources";
import { pageSearchText } from "@/lib/search";

/** Create the default properties + views for a fresh database page. */
export async function seedDatabaseStructure(
  databasePageId: string,
  includeExamples = true,
  db: Prisma.TransactionClient = prisma,
  initialView?: DesktopViewType,
  source?: {preset:SourcePreset;zh:boolean},
  chart?: ChartKind,
): Promise<void> {
  if (source) {
    const layout = initialView ?? "TABLE";
    const columns = sourceColumns(source.preset, layout, source.zh);
    for (const [index, field] of columns.entries()) {
      const config = index === 0 ? {primary:true} :
        field.type === "STATUS" ? {options:statusOptions()} : undefined;
      await db.property.create({data:{
        databasePageId,...field,position:(index+1)*1000,config,
      }});
    }
    const type = isCanvas(layout) ? "TABLE" : layout;
    const labels:Record<DesktopViewType,string>={
      TABLE:"表格", BOARD:"看板", LIST:"列表", GALLERY:"画廊", TIMELINE:"时间轴", CALENDAR:"日历",
      CHART:"图表", MAP:"地图", DASHBOARD:"仪表盘", FORM:"表单", CUSTOM:"自定义", FEED:"动态",
    };
    await db.databaseView.createMany({data:[{
      databasePageId,type,position:1000,
      name:source.zh?labels[layout]:layout[0]+layout.slice(1).toLowerCase(),
      ...(isCanvas(layout) ? {config:{canvas:newCanvas(layout)}} :
        layout === "CHART" && chart ? {config:{chartType:chart}} :
        ["BOARD","LIST","GALLERY","CALENDAR","TIMELINE"].includes(layout) ? {config:{visiblePropertyIds:[]}} : {}),
    }]});
    return;
  }
  const name = await db.property.create({
    data: {
      databasePageId,
      name: "Name",
      type: "TEXT",
      position: 1000,
      config: { primary: true },
    },
  });
  const status = await db.property.create({
    data: {
      databasePageId,
      name: "Status",
      type: "STATUS",
      position: 2000,
      config: {
        options: statusOptions(),
      },
    },
  });
  await db.property.create({
    data: {
      databasePageId,
      name: "Owner",
      type: "PEOPLE",
      position: 3000,
    },
  });
  await db.property.create({
    data: {
      databasePageId,
      name: "Due",
      type: "DATE",
      position: 4000,
    },
  });

  const views: Prisma.DatabaseViewCreateManyInput[] = [
    { databasePageId, name: "Table", type: "TABLE", position: 1000 },
    { databasePageId, name: "Board", type: "BOARD", position: 2000, config: { groupByPropertyId: status.id } },
    { databasePageId, name: "List", type: "LIST", position: 3000 },
  ];
  if (isCanvas(initialView)) {
    views.push({
      databasePageId, type:"TABLE", name: initialView === "DASHBOARD" ? "Dashboard" : initialView === "FEED" ? "Feed" : "Custom",
      position: 0, config: {canvas: newCanvas(initialView)},
    });
  } else if (initialView) {
    const standard = views.find(view => view.type === initialView);
    if (standard) standard.position = 0;
    else {
      const place = initialView === "MAP" ? await db.property.create({ data: {
        databasePageId, type: "PLACE", name: "Place", position: 1500,
      } }) : null;
      views.push({
        databasePageId, type: initialView, name: initialView[0] + initialView.slice(1).toLowerCase(),
        position: 0, ...(place ? { config: { placePropertyId: place.id } } :
          initialView==="CHART" && chart ? {config:{chartType:chart}} : {}),
      });
    }
  }
  await db.databaseView.createMany({ data: views });

  if (!includeExamples) return;

  // A couple of starter rows so the views are not empty. The owning workspace
  // and author are shared, so resolve them once for the whole batch.
  const owner = await db.page.findUniqueOrThrow({
    where: { id: databasePageId },
    select: { workspaceId: true, createdById: true },
  });
  const seeded = [
    { name: "Draft the project brief", status: "doing" },
    { name: "Collect requirements", status: "todo" },
  ];
  for (const row of seeded) {
    const page = await db.page.create({
      data: {
        workspaceId: owner.workspaceId,
        // The parent is the database page `owner` was read from, and the row is
        // written into that very page's workspace — parent and row share one
        // workspace by construction (B08: `assertScopedParent` would be
        // redundant here).
        parentId: databasePageId,
        title: row.name,
        createdById: owner.createdById,
        // Starter rows are content too: index them like any other page.
        searchText: pageSearchText(row.name, null),
      },
      select: { id: true },
    });
    await db.propertyValue.create({
      data: {
        propertyId: name.id,
        pageId: page.id,
        value: { text: row.name },
      },
    });
    await db.propertyValue.create({
      data: {
        propertyId: status.id,
        pageId: page.id,
        value: { optionId: row.status },
      },
    });
  }
}
