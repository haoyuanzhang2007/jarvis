import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { replaceSelection, TextCell } from "./text-cell";

const render = (text: string, primary = false) => renderToStaticMarkup(createElement(TextCell,{
  text, primary, editable:true, label:"Response", placeholder:"—", commit: () => {},
}));
describe("text cells preserve long answers", () => {
  it("renders multiline data in a textarea, including in the title column", () => {
    expect(render("first\nsecond")).toContain(">first\nsecond</textarea>");
    expect(render("first\nsecond",true)).toContain("data-db-name");
    expect(render("first\nsecond",true)).toContain("<textarea");
    expect(render("first")).toContain("<input");
  });
  it("places the caret after pasted lines and keeps the unselected suffix", () => {
    expect(replaceSelection("left middle right",5,11,"a\r\nb")).toEqual({value:"left a\nb right",caret:8});
    expect(replaceSelection("你好",1,1,"\n")).toEqual({value:"你\n好",caret:2});
  });
});

