import {describe,expect,it} from "vitest";
import JSZip from "jszip";
import {conversationFromJSON,conversationFromText,shareURL,validConversation} from "./transcript";
import {createImportSession,jsonScanner,readConversations,type ImportReply} from "./archive";
import {conversationsFromHTML} from "./html";
import {conversationDoc} from "./document";
import {conversationChoices,rememberState,sessionKey} from "../visuals/session";
import {VISUAL} from "../visuals/spec";
import {readPasted} from "@/components/chat-import/reader";
import {fromEmbeddedScripts} from "./share-stream";

const msg=(role:string,body:string)=>({author:{role},content:{parts:[body],content_type:"text"}});
const sample={
  title:"Exercise",current_node:"current",mapping:{
    root:{message:msg("system","not visible")},
    ask:{parent:"root",message:msg("user","Explain 👋, [{a}] and \"x\".")},
    other:{parent:"ask",message:msg("assistant","discarded branch")},
    call:{parent:"ask",message:{...msg("assistant","not visible"),recipient:"tool"}},
    tool:{parent:"call",message:msg("tool","not visible")},
    hidden:{parent:"tool",message:{...msg("assistant","not visible"),metadata:{is_visually_hidden_from_conversation:true}}},
    answer:{parent:"hidden",message:{...msg("assistant","Visible."),channel:"final"}},
    current:{parent:"answer",message:msg("tool","not visible")},
  },
};
const turns=[{role:"user",body:"Explain 👋, [{a}] and \"x\"."},{role:"assistant",body:"Visible."}];
const openui="```openui\nroot = Slider($t, 0, 5, 1)\n$t = 2\n```";
const link="https://chatgpt.com/share/12345678-0000-0000-0000-1234567890ab";

describe("ChatGPT transfer",()=>{
  it("keeps only the selected visible branch, including parents of a trailing tool record",()=>{
    expect(conversationFromJSON(sample)?.turns).toEqual(turns);
    expect(conversationFromJSON({mapping:{a:{parent:"b"},b:{parent:"a"}},current_node:"b"})).toBeNull();
    expect(conversationFromJSON({messages:[{role:"assistant",content:"not visible",channel:"analysis"},{role:"assistant",content:"not visible",metadata:{is_reasoning:true}}]})).toBeNull();
    expect(conversationFromJSON({messages:[{role:"user",content:{parts:["Photo",{content_type:"image_asset_pointer",asset_pointer:"file://hidden"}]}}]})).toMatchObject({missing:1,turns:[{body:"Photo"}]});
  });
  it("recognizes a mixed-language transcript without splitting code samples",async()=>{
    const value="You said:\r\n提问一\r\nChatGPT 说：\r\n答案一\n```txt\nYou said: data only\n```\n\n你说：提问二\nChatGPT said:\nAnswer two.";
    expect(conversationFromText(value).turns).toEqual([
      {role:"user",body:"提问一"},{role:"assistant",body:"答案一\n```txt\nYou said: data only\n```"},
      {role:"user",body:"提问二"},{role:"assistant",body:"Answer two."},
    ]);
    expect((await readPasted("w",JSON.stringify(sample),"")).turns).toEqual(turns);
    expect(conversationFromText("Untitled\n\nPlain text").turns).toEqual([{role:"text",body:"Untitled\n\nPlain text"}]);
  });
  it("preserves math, code, tables and labels as native blocks without making external requests",()=>{
    const chat=conversationFromText("You said:\nShow this.\nChatGPT said:\n**Speed** \\(v=2t\\).\n\n\\[s=t^2\\]\n\n| t | s |\n| --- | --- |\n| 2 | 4 |\n\n`$x$`\n\n```py\ns='$x$'\n```\n\n![remote](https://example.invalid/unsafe.png)");
    const {content}=conversationDoc(chat,{zh:true});
    expect(content.filter(b=>b.type==="heading").map(b=>b.content?.[0].text)).toEqual(["你","ChatGPT"]);
    expect(JSON.stringify(content)).toContain('"type":"inlineMath","attrs":{"latex":"v=2t"}');
    expect(content).toContainEqual({type:"blockMath",attrs:{latex:"s=t^2"}});
    expect(content.find(b=>b.type==="table")?.content).toHaveLength(2);
    expect(content.find(b=>b.type==="codeBlock")?.content?.[0].text).toBe("s='$x$'");
    expect(content.some(b=>b.type==="image")).toBe(false);
  });
  it("maps the current local controls to the right figure despite earlier display equations",()=>{
    const chat=validConversation({title:"Motion",turns:[{id:"m",role:"assistant",body:["First", "\\[v=2t\\]",openui,"Next",openui].join("\n\n")}]});
    const key=(index:number,workspaceId="w")=>sessionKey({workspaceId,messageId:"m"},index);
    rememberState(key(0),{$t:4});rememberState(key(1),{$t:1});rememberState(key(0,"other"),{$t:3});
    const choices=JSON.parse(JSON.stringify(conversationChoices("w",["m"])));
    expect(Object.values(choices)).toEqual([{$t:4},{$t:1}]);
    rememberState(key(0),null);rememberState(key(1),null);rememberState(key(0,"other"),null);
    const nodes=(localWorkspace?:string)=>conversationDoc(chat,{zh:false,choices,localWorkspace}).content.filter(b=>b.type===VISUAL).map(b=>b.attrs?.state);
    expect(nodes("w")).toEqual([{$t:4},{$t:1}]);
    expect(nodes()).toEqual([null,null]);
  });
  it("keeps ordinary HTML code inert unless the user wants a visual",()=>{
    const chat=conversationFromText("ChatGPT said:\n```html\n<h1>Chart</h1>\n```");
    expect(conversationDoc(chat,{zh:false}).content[1].type).toBe("codeBlock");
    expect(conversationDoc(chat,{zh:false,renderExamples:true}).content[1].type).toBe(VISUAL);
  });
  it("extracts the visible turns from rendered HTML, excluding UI and hidden records",()=>{
    const html='<title>ChatGPT – Kinematics</title><article data-turn="user"><h5 class="sr-only">You said:</h5><div data-message-author-role="user">Hello</div></article>'+
      '<article data-turn="assistant"><div data-testid="thinking" data-message-author-role="assistant">Hidden</div><div data-message-author-role="assistant"><div class="markdown"><p><strong>Hi</strong> <span class="katex"><math><annotation encoding="application/x-tex">x^2</annotation></math></span></p><p><a href="https://example.org/?utm_source=chatgpt.com">Ref</a></p><pre><code class="language-ts">const x = 2</code></pre><button>Copy</button><script>not visible</script></div></div></article>';
    const [chat]=conversationsFromHTML(html,true);
    expect(chat.title).toBe("Kinematics");
    expect(chat.turns).toHaveLength(2);
    expect(chat.turns[0]).toEqual({role:"user",body:"Hello"});
    const answer=chat.turns[1].body;
    expect(answer).toContain("**Hi** \\(x^2\\)");
    expect(answer).toContain("```ts\nconst x = 2\n```");
    expect(answer).not.toMatch(/Hidden|Copy|visible|utm_/);
  });
  it("reads Next data and positional React Router payloads as data only",()=>{
    const next='<script id="__NEXT_DATA__" type="application/json">'+JSON.stringify({props:{pageProps:{serverResponse:{data:sample}}}})+"</script>";
    expect(conversationsFromHTML(next)[0].turns).toEqual(turns);
    expect(conversationsFromHTML(next,true)).toEqual([]);
    const data=[{_1:2,_3:4},"title","Title","linear_conversation",[5],{_6:7,_8:9},"author",{_10:11},"content",{_12:13},"role","assistant","parts",[14],"Hello"];
    const stream="window.__reactRouterContext.streamController.enqueue("+JSON.stringify(JSON.stringify(data)+"\n")+");";
    expect(fromEmbeddedScripts([stream])[0]?.turns).toEqual([{role:"assistant",body:"Hello"}]);
    expect(fromEmbeddedScripts(["window.run(); let chatData = arbitrary()"])).toEqual([]);
  });
  it("normalizes public share urls only and refuses private link imports",()=>{
    expect(shareURL(link+"?tracking=1#fragment")).toBe(link);
    expect(shareURL(link.replace("chatgpt.com","chat.openai.com"))).toBe(link);
    for(const url of [link.replace("https","http"),link+"/extra",link.replace(".com/",".com.example.org/"),link.replace("share","c"),"http://127.0.0.1/"])expect(shareURL(url)).toBeNull();
    expect(()=>conversationFromText(link.replace("share","c"))).toThrow("private");
  });
  it("bounds payloads, invalid bodies, turns and roles",()=>{
    expect(()=>validConversation({turns:[{role:"user",body:"z".repeat(1800001)}]})).toThrow("large");
    expect(()=>validConversation({turns:new Array(5001).fill({role:"user",body:"Q"})})).toThrow("large");
    expect(()=>validConversation({turns:[{role:"tool",body:"x"}]})).toThrow("format");
    expect(()=>validConversation({turns:[{role:"user",body:123}]})).toThrow("format");
  });
});

describe("Offline archive reader",()=>{
  it("scans object boundaries across arbitrary chunk and character splits",()=>{
    const text=JSON.stringify([sample,{...sample,title:"Other"}]);
    for(const step of [1,2,7,17,32,text.length]){
      const found:unknown[]=[];
      const parser=jsonScanner(chat=>found.push(chat.turns));
      for(let i=0;i<text.length;i+=step)parser.write(text.slice(i,i+step));
      parser.finish();
      expect(found).toEqual([turns,turns]);
    }
  });
  it("lists split compressed exports and returns only the selected thread",async()=>{
    const zip=new JSZip();
    zip.file("data/conversations-000.json",JSON.stringify([sample]));
    zip.file("data/conversations-001.json",JSON.stringify([{...sample,title:"Other"}]));
    zip.file("account.json","private metadata");
    zip.file("index.html","<article data-turn='user'>duplicate</article>");
    const file=new File([await zip.generateAsync({type:"arraybuffer",compression:"DEFLATE"})],"export.zip");
    const events:ImportReply[]=[];
    const load=createImportSession(reply=>events.push(reply));
    await load({type:"read",file});
    expect(events[0]).toMatchObject({type:"list",entries:[{id:0,title:"Exercise"},{id:1,title:"Other"}]});
    await load({type:"pick",id:1});
    expect(events[1]).toMatchObject({type:"result",conversation:{title:"Other",turns}});
  });
  it("rejects an incomplete array, unrelated archive, and invalid encoding",async()=>{
    for(const input of ["{}", "[{\"messages\":[",new Uint8Array([0xff,0xff])]){
      const file=new File([input],"conversations.json");
      const events:ImportReply[]=[];
      await createImportSession(reply=>events.push(reply))({type:"read",file});
      expect(events.at(-1)?.type).toBe("error");
    }
    const file=new File([await new JSZip().file("account.txt","test").generateAsync({type:"arraybuffer"})],"export.zip");
    await expect(readConversations(file,()=>{})).rejects.toThrow("archive");
  });
});


it("preserves common pasted superscripts, subscripts and TeX source attributes",()=>{
  const [conversation]=conversationsFromHTML('<article data-turn="assistant"><p>H<sub>2</sub>O, m<sup>2</sup> and <span data-math="x^2">x<sup>2</sup></span>.</p></article>',true);
  expect(conversation.turns[0].body).toBe("H₂O, m² and \\(x^2\\).");
  expect(JSON.stringify(conversationDoc(conversation,{zh:true}))).toContain('"latex":"x^2"');
});
