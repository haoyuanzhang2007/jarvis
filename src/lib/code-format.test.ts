import { describe, expect, it } from "vitest";
import { parserForBlock, formatBlockInWorker, MAX_FORMAT_SIZE } from "./code-format";
import { formatSource } from "./code-format-runner";
import { parseFenceOptions, codeFenceOptions } from "./code-block";
import { blocksToMarkdown, markdownToTipTap } from "./markdown";
import { markdownToDoc, docToHtml } from "./serialize";
import { normalizePasteHtml } from "./paste";
import { blocksToHtml } from "./html-export";

describe("local block formatting", () => {
  it.each([
    ["js","const tide=2","const tide = 2;"],
    ["tsx","let n:number=2\n","let n: number = 2;\n"],
    ["json",'{"x":1}','{ "x": 1 }'],
    ["html","<div  id='abc'>hi</div>",'<div id="abc">hi</div>'],
    ["css","p{color:red}","p {\n  color: red;\n}"],
    ["less",".a{margin:0}",".a {\n  margin: 0;\n}"],
    ["scss",".b{margin:0}",".b {\n  margin: 0;\n}"],
    ["md","-   hello","- hello"],
    ["graphql","query A{users{id}}","query A {\n  users {\n    id\n  }\n}"],
    ["yml","demo:    2","demo: 2"],
  ])("formats %s with only its parser", async (lang,input,expected)=>{
    const parser=parserForBlock(lang);
    expect(parser).not.toBeNull();
    expect(await formatSource(input,parser!)).toBe(expected);
  });
  it("does not execute scripts or guess unsupported parsers",async()=>{
    const before=Object.keys(globalThis);
    await formatSource("globalThis.neverRun = 9","babel");
    expect(Object.keys(globalThis)).toEqual(before);
    await expect(formatSource("const ???","babel")).rejects.toThrow();
    expect(parserForBlock("python")).toBeNull();
    expect(parserForBlock("__proto__")).toBeNull();
    expect(await formatBlockInWorker({text:"x".repeat(MAX_FORMAT_SIZE+1),parser:"babel"})).toEqual({error:"size"});
  });
});

describe("code presentation in exports and pasted text",()=>{
  const attrs={language:"javascript",caption:'A "wrap" example',wrap:true,lineNumbers:true};
  const node={type:"codeBlock",attrs,content:[{type:"text",text:"const tide = 2;"}]};
  it("preserves attributes on both Markdown paths",()=>{
    const markdown=blocksToMarkdown([node]);
    expect(markdownToTipTap(markdown)[0]).toEqual(node);
    expect(markdownToDoc(markdown).content?.[0]).toEqual(node);
  });
  it("only reads options outside the caption",()=>{
    const options={caption:'Do not wrap or show lineNumbers'};
    expect(parseFenceOptions(codeFenceOptions(options).slice(2,-1))).toEqual(options);
  });
  it("makes wrapping portable through both HTML exporters",()=>{
    const html=blocksToHtml([node]);
    expect(normalizePasteHtml(html).blocks[0]).toMatchObject(node);
    expect(docToHtml({type:"doc",content:[node]})).toContain('data-wrap="true"');
  });
});
