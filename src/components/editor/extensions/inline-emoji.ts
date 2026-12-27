import { Node } from "@tiptap/core";
import { customEmoji } from "@/lib/custom-emoji";

export const InlineEmoji=Node.create({
  name:"inlineEmoji",group:"inline",inline:true,atom:true,selectable:false,
  addAttributes(){return {name:{default:null},src:{default:null}};},
  parseHTML(){return [{
    tag:"span[data-inline-emoji]",
    getAttrs:element=>customEmoji({name:element.getAttribute("data-inline-emoji"),src:element.getAttribute("data-emoji-src")})??false,
  }];},
  renderHTML({node}){
    const item=customEmoji(node.attrs);
    if(!item)return ["span",{"data-invalid-emoji":""},"�"];
    const label=":"+item.name+":";
    return ["span",{"data-inline-emoji":item.name,"data-emoji-src":item.src,title:label},
      ["img",{src:item.src,alt:label,draggable:"false",decoding:"async"}]];
  },
  renderText({node}){
    const item=customEmoji(node.attrs);
    return item?":"+item.name+":":"�";
  },
});
