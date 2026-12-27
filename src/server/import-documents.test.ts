import {beforeEach,describe,expect,it,vi} from "vitest";
import JSZip from "jszip";
import { readEpub } from "./import-book";
import { boundedWordDocument,decodeText,saveDocument,sectionsToBlocks,textParagraphs } from "./import-documents";
import { csvToMatrix } from "@/lib/serialize";

const mock=vi.hoisted(()=>({
  tx:{page:{findFirst:vi.fn(),create:vi.fn(),update:vi.fn()}},
  copy:vi.fn(),finish:vi.fn(),record:vi.fn(),read:vi.fn()
}));
vi.mock("@/lib/db",()=>({prisma:{$transaction:(fn:(tx:typeof mock.tx)=>Promise<unknown>)=>fn(mock.tx)}}));
vi.mock("@/lib/local-mode",()=>({localMode:()=>true}));
vi.mock("./import-history",()=>({recordImport:mock.record}));
vi.mock("./agent/reader",()=>({extractDocumentPages:mock.read}));
vi.mock("./agent/asset-batch",()=>({AssetBatch:class{copy=mock.copy;finish=mock.finish}}));

const actor={userId:"me",workspaceId:"home",role:"MEMBER" as const};
const file=new File(["pdf"],"Seminar.pdf");
beforeEach(()=>{
  vi.resetAllMocks();
  mock.read.mockResolvedValue(["Opening","","Conclusion"]);
  mock.tx.page.create.mockResolvedValue({id:"draft"});
  mock.copy.mockResolvedValue({url:"/api/uploads/local.pdf"});
});
describe("user-selected documents",()=>{
  it("preserves blank lines and meaningful source page numbers",()=>{
    const value=decodeText(new TextEncoder().encode("第一行\r\n\r\nsecond"));
    expect(textParagraphs(value)).toHaveLength(3);
    expect(sectionsToBlocks(["one","","three"],"pdf",false).content[2].content?.[0].text).toBe("Page 3");
    expect(sectionsToBlocks(["","三"],"pptx",true).content[0].content?.[0].text).toBe("幻灯片 2");
    expect(()=>decodeText(new Uint8Array([255]))).toThrow("UTF-8");
    expect(()=>decodeText(new Uint8Array([97,0]))).toThrow("UTF-8");
    expect(()=>textParagraphs("\n".repeat(20000))).toThrow("too many");
  });
  it("counts parsed fields instead of punctuation inside quoted CSV text",()=>{
    expect(csvToMatrix('Name,Data\nA,"1,\n,3"',",",true,4)).toEqual([["Name","Data"],["A","1,\n,3"]]);
    expect(()=>csvToMatrix("n,v\na,b,c",",",true,4)).toThrow("too large");
  });
  it("saves a local PDF preview and warns when a numbered page is image-only",async()=>{
    const result=await saveDocument(actor,file,"pdf",false,new AbortController().signal);
    expect(result.pages).toBe(3);
    expect(result.warnings).toHaveLength(1);
    const data=mock.tx.page.update.mock.calls[0][0].data;
    expect(data.content.content[0].type).toBe("pdfPreview");
    expect(data.searchText).toContain("Conclusion");
    expect(mock.finish).toHaveBeenCalledWith(true);
    expect(mock.record).toHaveBeenCalledWith("home","me","draft","pdf");
  });
  it("rechecks a stale parent inside the write, without falling back to the root",async()=>{
    mock.tx.page.findFirst.mockResolvedValue(null);
    await expect(saveDocument(actor,file,"pdf",false,new AbortController().signal,undefined,"moved")).rejects.toThrow("Choose a page");
    expect(mock.tx.page.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where:{id:"moved",workspaceId:"home",locked:false,isArchived:false,type:"PAGE",deletedAt:null}
    }));
    expect(mock.tx.page.create).not.toHaveBeenCalled();
    expect(mock.copy).not.toHaveBeenCalled();
    expect(mock.record).not.toHaveBeenCalled();
  });
  it("releases staged files when a write fails and never reports a completed import",async()=>{
    mock.tx.page.update.mockRejectedValueOnce(new Error("injected"));
    await expect(saveDocument(actor,file,"pdf",false,new AbortController().signal)).rejects.toThrow("injected");
    expect(mock.finish).toHaveBeenCalledWith(false);
    expect(mock.record).not.toHaveBeenCalled();
  });
  it("stops before copying the original after cancellation",async()=>{
    await expect(saveDocument(actor,file,"pdf",false,AbortSignal.abort())).rejects.toThrow();
    expect(mock.tx.page.create).not.toHaveBeenCalled();
  });
});

function archive(files:Record<string,string>){
  const zip=new JSZip();
  for(const [path,text] of Object.entries(files))zip.file(path,text);
  return zip;
}
const word=async(document:string)=>new File([await archive({
  "word/document.xml":document,"unrelated.txt":"outside","_rels/.rels":"<Relationships/>"
}).generateAsync({type:"arraybuffer"})],"notes.docx");

describe("bounded Office and book unpacking",()=>{
  it("rebuilds the Word package with only document assets and rejects entity declarations",async()=>{
    const safe=await boundedWordDocument(await word("<document/>"));
    const files=await JSZip.loadAsync(await safe.arrayBuffer());
    expect(files.file("word/document.xml")).toBeTruthy();
    expect(files.file("unrelated.txt")).toBeNull();
    await expect(boundedWordDocument(await word("<!DOCTYPE root><document/>"))).rejects.toThrow(".docx");
  });
  const book=(link:string)=>archive({
    "META-INF/container.xml":'<container><rootfiles><rootfile full-path="OPS/main.opf"/></rootfiles></container>',
    "OPS/main.opf":'<package><manifest><item id="last" href="last.xhtml" media-type="application/xhtml+xml"/><item id="first" href="'+link+'" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="first"/><itemref idref="last"/></spine></package>',
    "OPS/last.xhtml":"<p>Last</p>","OPS/first.xhtml":"<p>First</p>"
  }).generateAsync({type:"nodebuffer"});
  it("follows reading order and keeps chapter breaks",async()=>{
    const parsed=await readEpub(await book("first.xhtml#heading"));
    expect(parsed.chapters).toBe(2);
    expect(parsed.blocks.map(b=>b.content?.[0]?.text??b.type)).toEqual(["First","horizontalRule","Last"]);
  });
  it.each(["https://example.org/first.xhtml","../../first.xhtml"])("never loads an out-of-book chapter %s",async path=>{
    await expect(readEpub(await book(path))).rejects.toThrow("EPUB");
  });
});
