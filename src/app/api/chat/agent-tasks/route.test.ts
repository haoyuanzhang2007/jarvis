import {beforeEach,describe,expect,it,vi} from "vitest";
import {POST} from "./route";
const f=vi.hoisted(()=>({cancel:vi.fn(),claim:vi.fn(),ready:vi.fn(),owner:vi.fn(),user:vi.fn(),run:vi.fn(),guard:vi.fn()}));
vi.mock("@/lib/auth",()=>({getCurrentUser:f.user}));
vi.mock("@/lib/api-guard",()=>({rateLimit:f.guard}));
vi.mock("@/server/codex/access",()=>({codexOwner:f.owner}));
vi.mock("@/server/agent/execution-queue",()=>({cancelExecution:f.cancel,claimExecution:f.claim,readyForWork:f.ready}));
vi.mock("@/server/agent/trigger-runner",()=>({performExecution:f.run}));
const actor={workspaceId:"space",userId:"owner"};
function post(data:Record<string,unknown>,headers:Record<string,string>={}){
 return POST(new Request("http://127.0.0.1/api/chat/agent-tasks",{method:"POST",body:JSON.stringify({workspaceId:"space",...data}),
   headers:{"sec-fetch-site":"same-origin","content-type":"application/json","x-latent-agent-task":"1",...headers}}));
}
beforeEach(()=>{
 vi.resetAllMocks();
 f.user.mockResolvedValue({id:"owner"});
 f.owner.mockResolvedValue("owner");
});
describe("local agent wake-up endpoint",()=>{
 it("accepts an owner wake-up, never prompt, model, target or external inputs",async()=>{
   for(const payload of [{instruction:"read"},{threadId:"id"},{agentId:"id"},{model:"override"},{action:"activate"},{sourceId:"page"},{workspaceId:"bad /"}]){
    expect((await post({action:"run",...payload})).status).toBe(400);
   }
   expect((await post({action:"run"},{"sec-fetch-site":"cross-site"})).status).toBe(403);
   expect((await post({action:"run"},{"x-latent-agent-task":""})).status).toBe(403);
   expect((await post({action:"run"},{"content-type":"text/plain"})).status).toBe(403);
   f.owner.mockResolvedValue(null);
   for(const action of ["check","run"])expect((await post({action})).status).toBe(403);
   expect((await post({action:"stop",id:"id"})).status).toBe(403);
   for(const m of [f.claim,f.cancel,f.ready,f.run])expect(m).not.toHaveBeenCalled();
 });
 it("honors rate limits and never creates an idle chat",async()=>{
   f.guard.mockReturnValueOnce(new Response(null,{status:429}));
   expect((await post({action:"run"})).status).toBe(429);
   f.ready.mockResolvedValue(false);
   expect(await (await post({action:"check"})).json()).toEqual({ready:false});
   f.claim.mockResolvedValue(null);
   expect((await post({action:"run"})).status).toBe(204);
   expect(f.claim).toHaveBeenCalledWith(actor);
   expect(f.run).not.toHaveBeenCalled();
 });
 it("streams status without leaking stored task instructions and supports owner stop",async()=>{
   f.claim.mockResolvedValue({id:"exec",instruction:"private",agentId:"a"});
   f.run.mockImplementation(async (_actor,_job,notify)=>{notify({type:"started",id:"exec",threadId:"thread",agentId:"a"})});
   const reply=await post({action:"run"});
   expect(reply.headers.get("content-type")).toContain("application/x-ndjson");
   expect(JSON.parse(await reply.text())).toEqual({type:"started",id:"exec",threadId:"thread",agentId:"a"});
   f.cancel.mockResolvedValue(true);
   expect(await (await post({action:"stop",id:"exec"})).json()).toEqual({ok:true});
   expect(f.cancel).toHaveBeenCalledWith(actor,"exec");
 });
});
