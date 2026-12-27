import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * R31.20/R31.22 — the user-facing schedule actions: set/edit/clear, pause and
 * resume, authorization and input validation.
 *
 * Authorization is the same `authorizeDatabase` path manual template
 * application uses; the tests prove an unavailable database refuses before any
 * update, and that config (saved values) survives a schedule change.
 */

const db = vi.hoisted(() => ({
  pageFindUnique: vi.fn(),
  templateFindUnique: vi.fn(),
  templateUpdate: vi.fn(),
  templateUpdateMany: vi.fn(),
  templateCreate: vi.fn(),
  propertyFindMany: vi.fn(),
  templateFindFirst: vi.fn(),
  templateFindMany: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  prisma: {
    page: { findUnique: db.pageFindUnique },
    property: { findMany: db.propertyFindMany },
    template: {
      findFirst: db.templateFindFirst,
      findMany: db.templateFindMany,
      updateMany: db.templateUpdateMany,
      create: db.templateCreate,
      findUnique: db.templateFindUnique,
      update: db.templateUpdate,
    },
  },
}));

vi.mock("@/lib/auth", () => ({
  requireUser: vi.fn(async () => ({ id: "user-1" })),
}));
vi.mock("@/lib/permissions", () => ({
  getWorkspaceAccess: vi.fn(async () => ({ role: "MEMBER" })),
  canEditContent: vi.fn(() => true),
}));
vi.mock("@/lib/guest-access", () => ({
  guestReadablePageIds: vi.fn(async () => new Set<string>()),
}));
vi.mock("@/lib/webhooks", () => ({ dispatchWebhooks: vi.fn(async () => undefined) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import {
  saveTemplateDraftAction,
  duplicateDatabaseTemplateAction,
  setTemplatePausedAction,
  setTemplateRecurrenceAction,
} from "./database";

const DB = "db-1";
const now = new Date(2026, 0, 5, 9, 37);

const databasePage = {
  id: DB,
  workspaceId: "ws-1",
  type: "DATABASE",
  schemaLocked: false,
  permissions: [],
};

const template = (over: Record<string, unknown> = {}) => ({
  id: "t-1",
  databasePageId: DB,
  config: { values: [{ propertyId: "p-1", value: { text: "hello" } }] },
  recurrence: "daily",
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  db.pageFindUnique.mockResolvedValue(databasePage);
  db.templateFindUnique.mockImplementation(
    async (args: { where: { id?: string }; select?: Record<string, boolean> }) => {
      if (args.where?.id !== "t-1") return null;
      const source = template();
      if (!args.select) return source;
      const projected: Record<string, unknown> = {};
      for (const [field, wanted] of Object.entries(args.select)) {
        if (wanted) projected[field] = (source as Record<string, unknown>)[field];
      }
      return projected;
    },
  );
  db.templateUpdate.mockResolvedValue({});
  db.templateUpdateMany.mockResolvedValue({ count: 1 });
  db.templateCreate.mockResolvedValue({ id: "copy-1" });
  db.propertyFindMany.mockResolvedValue([
    {id: "title", name: "Name", type:"TEXT", config:{primary:true}},
    {id: "p-1", name: "Subject", type:"TEXT", config:{}},
    {id: "p-2", name: "Link", type:"RELATION", config:{}},
  ]);
});

/** The `data` of the last `template.update` call. */
function updated(): Record<string, unknown> {
  const call = db.templateUpdate.mock.calls.at(-1);
  return ((call?.[0] as { data?: Record<string, unknown> })?.data ?? {}) as Record<
    string,
    unknown
  >;
}

describe("setTemplateRecurrenceAction (R31.20)", () => {
  it("stores the cadence, a pinned next run and the anchor while preserving values", async () => {
    const result = await setTemplateRecurrenceAction("t-1", "weekly", {
      hour: 9,
      minute: 0,
      now,
    });

    expect(result).toEqual({
      ok: true,
      nextRunAt: new Date(2026, 0, 12, 9, 0).toISOString(),
      paused: false,
    });
    expect(updated()).toMatchObject({
      recurrence: "weekly",
      nextRunAt: new Date(2026, 0, 12, 9, 0),
      paused: false,
    });
    expect(updated().config).toMatchObject({
      anchorAt: new Date(2026, 0, 5, 9, 0).toISOString(),
      values: [{ propertyId: "p-1", value: { text: "hello" } }],
    });
  });

  it("clears the schedule without dropping saved values or the anchor", async () => {
    const result = await setTemplateRecurrenceAction("t-1", null, { now });
    expect(result).toMatchObject({ ok: true, nextRunAt: null, paused: false });
    expect(updated()).toMatchObject({ recurrence: null, nextRunAt: null, paused: false });
    expect(updated().config).not.toHaveProperty("anchorAt");
    expect(updated().config).toMatchObject({
      values: [{ propertyId: "p-1", value: { text: "hello" } }],
    });
  });

  it("refuses an unknown cadence before writing", async () => {
    const result = await setTemplateRecurrenceAction("t-1", "hourly", { now });
    expect(result).toEqual({ error: "Choose a valid schedule." });
    expect(db.templateUpdate).not.toHaveBeenCalled();
  });

  it("answers a missing template exactly like an unknown one", async () => {
    const result = await setTemplateRecurrenceAction("t-missing", "daily", { now });
    expect(result).toEqual({ error: "Template not found." });
    expect(db.templateUpdate).not.toHaveBeenCalled();
  });

  it("refuses when the caller cannot edit the owning database", async () => {
    db.pageFindUnique.mockResolvedValue(null);
    const result = await setTemplateRecurrenceAction("t-1", "daily", { now });
    expect(result).toEqual({ error: "Database not found." });
    expect(db.templateUpdate).not.toHaveBeenCalled();
  });
});

describe("setTemplatePausedAction (R31.22)", () => {
  it("pauses without losing the cadence", async () => {
    const result = await setTemplatePausedAction("t-1", true, { now });
    expect(result).toEqual({ ok: true, paused: true, nextRunAt: null });
    expect(updated()).toEqual({ paused: true });
  });

  it("resumes by re-deriving nextRunAt from now, never back-filling", async () => {
    db.templateFindUnique.mockResolvedValue({
      databasePageId: DB,
      recurrence: "daily",
      config: { anchorAt: new Date(2025, 0, 1, 9, 0).toISOString() },
    });

    const result = await setTemplatePausedAction("t-1", false, { now });
    expect(result).toEqual({
      ok: true,
      paused: false,
      nextRunAt: new Date(2026, 0, 6, 9, 0).toISOString(),
    });
    expect(updated()).toEqual({
      paused: false,
      nextRunAt: new Date(2026, 0, 6, 9, 0),
    });
  });

  it("refuses to pause a manual template", async () => {
    db.templateFindUnique.mockResolvedValue({
      databasePageId: DB,
      recurrence: null,
      config: null,
    });
    const result = await setTemplatePausedAction("t-1", true, { now });
    expect(result).toEqual({ error: "Template has no schedule." });
    expect(db.templateUpdate).not.toHaveBeenCalled();
  });
});

describe("database template drafts", () => {
  const content = { type:"doc", content:[{ type:"paragraph", content:[{ type:"text", text:"Goals" }] }] };
  const draft = {
    name:"  Seminar  ", icon: null, body:JSON.stringify(content),
    values:[{ propertyId:"p-1", value:{text:"Fieldwork"} }],
  };
  it("saves the title, body, property defaults and schedule without creating a page", async () => {
    db.templateFindFirst.mockResolvedValue({ position: 4000 });
    const result = await saveTemplateDraftAction(DB, {
      ...draft, schedule:{recurrence:"weekdays", hour:9, minute:30},
    });
    expect(result).toMatchObject({ ok:true, id:"copy-1" });
    expect(db.templateCreate.mock.calls[0][0].data).toMatchObject({
      databasePageId:DB, position:5000, createdById:"user-1", name:"Seminar", content,
      recurrence:"weekdays", paused:false, nextRunAt:expect.any(Date),
      config:{ revision:expect.any(String), anchorAt:expect.any(String),
        values:[...draft.values, {propertyId:"title",value:{text:"Seminar"}}] },
    });
  });

  it("rejects foreign, readonly, repeated and primary properties, malformed docs and unknown templates", async () => {
    for (const change of [
      {id:"outside"}, {body:"{"}, {values:[...draft.values,...draft.values]},
      ...["foreign","p-2","title"].map(propertyId=>({values:[{propertyId,value:{text:"Invalid"}}]})),
      {icon:"https://untrusted.invalid/image"},
    ]) {
      expect(await saveTemplateDraftAction(DB,{...draft,...change})).toHaveProperty("error");
    }
    expect(db.templateCreate).not.toHaveBeenCalled();
    expect(db.templateUpdateMany).not.toHaveBeenCalled();
  });

  it("keeps server-owned defaults and refuses stale edits, including a race during the save", async () => {
    const saved = { propertyId:"p-2",value:{ pageIds:["r1"] } };
    const config = {values:[saved],revision:"v1",anchorAt:now.toISOString()};
    db.templateFindUnique.mockResolvedValue({config,icon:null});
    const input = {...draft,id:"t-1",revision:"v1"};
    expect(await saveTemplateDraftAction(DB,{...input,revision:"v0"})).toHaveProperty("error");
    expect(db.templateUpdateMany).not.toHaveBeenCalled();
    db.templateUpdateMany.mockResolvedValueOnce({count:0});
    expect(await saveTemplateDraftAction(DB,input)).toHaveProperty("error");
    expect(await saveTemplateDraftAction(DB,input)).toHaveProperty("ok");
    expect(db.templateUpdateMany.mock.calls.at(-1)?.[0]).toMatchObject({
      where:{ id:"t-1",databasePageId:DB, config:{equals:config} },
      data:{ config:{ values:expect.arrayContaining([saved]),anchorAt:config.anchorAt } },
    });
  });

  it("duplicates the body without duplicating the running schedule or default flag",async ()=>{
    db.templateFindUnique.mockResolvedValue(template({
      config:{anchorAt:now.toISOString(),revision:"old"},content,name:"Seminar",position:4,icon:null,isDefault:true,
    }));
    expect(await duplicateDatabaseTemplateAction(DB,"t-1")).toEqual({ok:true,id:"copy-1"});
    const data = db.templateCreate.mock.calls[0][0].data;
    expect(data).toMatchObject({databasePageId:DB, name:"Seminar (2)",content,createdById:"user-1"});
    expect(data.config).not.toHaveProperty("anchorAt");
    expect(data.config.revision).not.toBe("old");
    expect(data).not.toHaveProperty("recurrence");
    expect(data).not.toHaveProperty("isDefault");
  });

  it("cannot create or copy templates on a removed database",async ()=>{
    db.pageFindUnique.mockResolvedValue({...databasePage,deletedAt:now});
    expect(await saveTemplateDraftAction(DB,draft)).toHaveProperty("error");
    expect(await duplicateDatabaseTemplateAction(DB,"t-1")).toHaveProperty("error");
    expect(db.templateCreate).not.toHaveBeenCalled();
  });
});
