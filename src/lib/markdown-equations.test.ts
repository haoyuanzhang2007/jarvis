import {describe,expect,it} from "vitest";
import {docToMarkdownFidelity} from "./markdown-fidelity";
import {blocksToMarkdown,hasMarkdown,markdownToTipTap,parseInline,parseMarkdown,inlineText} from "./markdown";
import {docToMarkdown,type BlockDoc} from "./blocks";
import {fromMarkdown} from "@/server/agent/documents";

describe("Equations shared by the assistant, editor and document import",()=>{
  it.each(["$x^2$","\\(x^2\\)"])("parses %s inline",input=>{
    expect(parseInline(input)).toEqual([{type:"math",value:"x^2",display:false}]);
    expect(inlineText(parseInline(input))).toEqual("x^2");
    expect(markdownToTipTap("f = "+input)[0].content?.[1]).toMatchObject({type:"inlineMath",attrs:{latex:"x^2"}});
  });
  it.each(["$$x^2$$","\\[x^2\\]","\\[\nx^2\n\\]","$$\nx^2\n$$"])("stores %s as one display equation",input=>{
    expect(markdownToTipTap("Example\n"+input+"\ncontinued")).toMatchObject([
      {type:"paragraph",content:[{text:"Example"}]},
      {type:"blockMath",attrs:{latex:"x^2"}},
      {type:"paragraph",content:[{text:"continued"}]},
    ]);
  });
  it("keeps code and money as plain values",()=>{
    expect(parseInline("`$x$`")).toEqual([{type:"code",value:"$x$"}]);
    expect(parseInline("It costs $5 and $10.")).toEqual([{type:"text",value:"It costs $5 and $10."}]);
    expect(parseInline("An escaped \\$5 today.")).toEqual([{type:"text",value:"An escaped $5 today."}]);
    expect(parseMarkdown("```tex\n\\[a_1*b\\]\n```")[0]).toMatchObject({type:"code",value:"\\[a_1*b\\]"});
  });
  it("detects math in otherwise plain content without guessing at currency",()=>{
    for (const source of ["\\(100\\)", "$n^2$", "$$2^n$$", "\\[\n17+35+48=100\n\\]"]) {
      expect(hasMarkdown(source)).toBe(true);
    }
    for (const source of ["100", "It costs $5 and $10.", "\\$5", "\\\\(100\\\\)"]) {
      expect(hasMarkdown(source)).toBe(false);
    }
  });
  it("round trips a sum with spaces, adjacent numbers and measurements without confusing currency",()=>{
    const doc=fromMarkdown("A\\(17\\)cm，\\(17 + 35\\)，\\(1\\)\\(2\\)。");
    for (const md of [docToMarkdown(doc), docToMarkdownFidelity(doc), blocksToMarkdown(doc.content)]) {
      expect(markdownToTipTap(md)).toMatchObject([{
        type:"paragraph", content:[
          {text:"A"},{type:"inlineMath",attrs:{latex:"17"}},{text:"cm，"},
          {type:"inlineMath",attrs:{latex:"17 + 35"}},{text:"，"},
          {type:"inlineMath",attrs:{latex:"1"}},{type:"inlineMath",attrs:{latex:"2"}},{text:"。"},
        ],
      }]);
    }
  });
  it("keeps numbers editable in headings, list items and table cells",()=>{
    const doc=fromMarkdown([
      "## 第 \\(2\\) 组",
      "- 合计 \\(100\\) 元",
      "| 变量 | 增长率 |",
      "| --- | --- |",
      "| \\(n^2\\) | \\(3.5\\%\\) |",
    ].join("\n"));
    expect(doc.content[0].content?.[1]).toMatchObject({type:"inlineMath",attrs:{latex:"2"}});
    expect(doc.content[1].content?.[0].content?.[0].content?.[1]).toMatchObject({type:"inlineMath",attrs:{latex:"100"}});
    const cells=doc.content[2].content?.[1].content;
    expect(cells?.map(cell=>cell.content?.[0].content?.[0])).toMatchObject([
      {type:"inlineMath",attrs:{latex:"n^2"}},{type:"inlineMath",attrs:{latex:"3.5\\%"}},
    ]);
  });
  it("creates editable equations via the same workspace MCP input as a report",()=>{
    const doc=fromMarkdown("Velocity \\(v = a_{x}t\\)\n\n\\[x=\\frac{1}{2}at^2\\]\n\nDone.");
    expect(doc.content[0].content?.[1]).toMatchObject({type:"inlineMath",attrs:{latex:"v = a_{x}t"}});
    expect(doc.content[1]).toMatchObject({type:"blockMath",attrs:{latex:"x=\\frac{1}{2}at^2"}});
    expect(markdownToTipTap(docToMarkdown(doc as BlockDoc))[1].type).toBe("blockMath");
    expect(()=>fromMarkdown("\\[\\input{local}\\]")).toThrow(/equation/);
  });
});

