import { beforeEach,afterEach,describe,expect,it,vi } from "vitest";
import { runLocalTemplates } from "./local-templates";

const m=vi.hoisted(()=>({
  findFirst:vi.fn(), findMany:vi.fn(), updateMany:vi.fn(), make:vi.fn(),
  role:vi.fn(), activity:vi.fn(), headers:vi.fn(),
}));
vi.mock("next/headers",()=>({headers:m.headers}));
vi.mock("@/lib/auth",()=>({requireUser:async()=>({id:"lin",name:"Lin"})}));
vi.mock("@/lib/permissions",()=>({getWorkspaceAccess:m.role}));
vi.mock("@/lib/activity",()=>({logActivity:m.activity}));
vi.mock("@/lib/db",()=>({prisma:{template:m}}));
vi.mock("@/server/template-materialization",()=>({materializeTemplateRow:m.make}));

const row={id:"t",databasePageId:"db",createdById:"lin",config:{localScheduleBy:"lin"},recurrence:"daily",nextRunAt:new Date(2026,3,1,8)};
const later=new Date(2026,4,13,8);
beforeEach(()=>{
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026,4,12,12));
  vi.stubEnv("LATENT_LOCAL","1");
  m.headers.mockResolvedValue(new Headers({host:"localhost:3401",origin:"http://localhost:3401"}));
  m.role.mockResolvedValue({role:"OWNER"});
  m.make.mockResolvedValue({status:"created",pageId:"row",occurrenceKey:"key"});
  m.findFirst.mockResolvedValueOnce(row).mockResolvedValue({nextRunAt:later});
  m.findMany.mockResolvedValue([row]);
});
afterEach(()=>{vi.useRealTimers();vi.resetAllMocks();vi.unstubAllEnvs();});
describe("local template clock",()=>{
  it("does not load templates for guests, external origins, or hosted deployments",async()=>{
    m.role.mockResolvedValueOnce({role:"GUEST"});
    await runLocalTemplates("ws");
    m.headers.mockResolvedValueOnce(new Headers({host:"localhost:3401",origin:"https://other.invalid"}));
    await runLocalTemplates("ws");
    vi.stubEnv("LATENT_LOCAL","0");
    vi.stubEnv("LATENT_RUNTIME","hosted");
    await runLocalTemplates("ws");
    expect(m.findFirst).not.toHaveBeenCalled();
  });
  it("uses the indexed first date only if there is nothing to do",async()=>{
    m.findFirst.mockReset().mockResolvedValueOnce(null).mockResolvedValue({nextRunAt:later});
    expect((await runLocalTemplates("ws")).next).toBeNull();
    expect((await runLocalTemplates("ws")).next).toBe(later.getTime());
    expect(m.findMany).not.toHaveBeenCalled();
  });
  it("catches up once with the stored clock, only on personal explicitly scheduled templates",async()=>{
    expect(await runLocalTemplates("ws")).toEqual({changed:true,next:later.getTime()});
    expect(m.findMany.mock.calls[0][0].where).toMatchObject({
      createdById:"lin", config:{path:["localScheduleBy"],equals:"lin"}, paused:false,
      databasePage:{workspaceId:"ws",type:"DATABASE",isArchived:false,deletedAt:null},
    });
    expect(m.make).toHaveBeenCalledTimes(1);
    expect(m.make.mock.calls[0][0]).toMatchObject({
      actorId:"lin",actorName:"Lin",database:{workspaceId:"ws",id:"db"},
      occurrence:{localOwner:"lin",scheduledFor:row.nextRunAt,nextRunAt:later},
    });
    expect(m.activity).toHaveBeenCalledTimes(1);
  });
  it("isolates corrupt schedules and does not create a second row on replay",async()=>{
    m.findMany.mockResolvedValue([{...row,recurrence:"wrong"},{...row,id:"bad"},{...row,id:"duplicate"},row]);
    m.make.mockRejectedValueOnce(new Error("stale property")).mockResolvedValueOnce({status:"duplicate"});
    expect((await runLocalTemplates("ws")).changed).toBe(true);
    expect(m.activity).toHaveBeenCalledTimes(1);
    expect(m.updateMany.mock.calls[0][0]).toMatchObject({
      where:{id:"duplicate",nextRunAt:row.nextRunAt,paused:false},data:{nextRunAt:later},
    });
  });
});
