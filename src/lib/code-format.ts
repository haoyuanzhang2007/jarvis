import { findCodeLanguage } from "./code-languages";

/** Parsers supported by the local formatter. No user code is evaluated. */
const parsers = {
  javascript: "babel",
  typescript: "typescript",
  json: "json",
  css: "css",
  scss: "scss",
  less: "less",
  html: "html",
  graphql: "graphql",
  markdown: "markdown",
  yaml: "yaml",
} as const;

export type BlockParser = (typeof parsers)[keyof typeof parsers];
export const MAX_FORMAT_SIZE=128*1024;
export function parserForBlock(language:string | null | undefined):BlockParser | null {
  const key = findCodeLanguage(language)?.value;
  return key && Object.hasOwn(parsers,key) ? parsers[key as keyof typeof parsers] : null;
}

type Source = { parser:BlockParser; text:string };
export type FormatResult =
  | {formatted:string}
  | {error:"invalid"|"size"|"unavailable"};

/** One disposable worker per explicit request. This keeps the parser off the
 * editor thread. The timeout also bounds work on malformed pasted input. */
export async function formatBlockInWorker(source:Source):Promise<FormatResult> {
  if(source.text.length>MAX_FORMAT_SIZE)return {error:"size"};
  let worker:Worker;
  try{
    worker=new Worker(new URL("./code-format.worker.ts",import.meta.url),{type:"module",name:"Jarvis code formatter"});
  }catch{
    return {error:"unavailable"};
  }
  return new Promise<FormatResult>(resolve=>{
    const finish=(result:FormatResult)=>{
      clearTimeout(timer);
      worker.terminate();
      resolve(result);
    };
    const timer=setTimeout(()=>finish({error:"unavailable"}),15000);
    worker.onmessage=(event:MessageEvent<FormatResult>)=>finish(event.data);
    worker.onerror=event=>{event.preventDefault();finish({error:"unavailable"});};
    worker.onmessageerror=()=>finish({error:"unavailable"});
    worker.postMessage(source);
  });
}
