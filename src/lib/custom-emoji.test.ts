import { describe, expect, it } from "vitest";
import { emojiName, customEmoji, customEmojiHtml, customEmojiMarkdown } from "./custom-emoji";
import { normalizePasteHtml } from "./paste";
import { blocksToMarkdown } from "./markdown";
import { blocksToHtml } from "./html-export";

const item={name:"ocean-lab",src:"/api/files/area_1/a-1.png"};
describe("workspace emoji",()=>{
  it("normalizes names, including CJK",()=>{
    expect(emojiName("  Ｏcean Lab ")).toBe(item.name);
    expect(emojiName("水边 🌊")).toBeNull();
    expect(emojiName("水边")).toBe("水边");
    for(const bad of [null,"","_","a".repeat(49),":a:","a/..","a\n<>","a'"])expect(emojiName(bad)).toBeNull();
  });
  it("embeds local raster files only",()=>{
    expect(customEmoji(item,"area_1")).toEqual(item);
    expect(customEmoji(item,"area_2")).toBeNull();
    for(const src of [item.src+"?s=a",item.src+".svg",item.src+"/..",item.src+'"','https://example.org/a.gif','data:image/png;base64,ABC']){
      const bad={...item,src};
      expect(customEmojiHtml(bad)).toBe("");
      expect(customEmojiMarkdown(bad)).toBe("");
    }
  });
  it("round-trips the inline atom over HTML and keeps the file in Markdown",()=>{
    const block={type:"paragraph",content:[{type:"inlineEmoji",attrs:item}]};
    const html=blocksToHtml([block]);
    expect(html).toContain('alt=":ocean-lab:"');
    expect(normalizePasteHtml(html).blocks).toMatchObject([block]);
    expect(blocksToMarkdown([block])).toBe(customEmojiMarkdown(item));
  });
});
