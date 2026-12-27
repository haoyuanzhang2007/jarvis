export type CustomEmoji={name:string;src:string};

export function emojiName(name:unknown) {
  if(typeof name!=="string")return null;
  const key=name.trim().normalize("NFKC").toLowerCase().replace(/\s+/gu,"-");
  return /^[\p{L}\p{N}][\p{L}\p{N}_-]{0,47}$/u.test(key)?key:null;
}

/** This inline atom may only reference a local raster image, never a URL
 * supplied by a remote paste or an HTML snippet. */
export function customEmoji(raw:unknown,workspaceId?:string):CustomEmoji|null{
  if(!raw||typeof raw!=="object")return null;
  const {src,name}=raw as CustomEmoji;
  const label=emojiName(name);
  if(!label || typeof src!=="string" || src.length>256)return null;
  const path=/^\/api\/files\/([\w-]+)\/[\w-]+\.(?:png|jpe?g|webp|gif)$/i.exec(src);
  if(!path || workspaceId&&path[1]!==workspaceId)return null;
  return {name:label,src};
}

export function customEmojiMarkdown(attrs:unknown){
  const item=customEmoji(attrs);
  return item?"![:"+item.name+":]("+item.src+")":"";
}

export function customEmojiHtml(attrs:unknown){
  const item=customEmoji(attrs);
  // Both strings pass the small alphabet allowlists above.
  return item?`<span data-inline-emoji="${item.name}" data-emoji-src="${item.src}"><img width="20" height="20" alt=":${item.name}:" src="${item.src}" /></span>`:"";
}
