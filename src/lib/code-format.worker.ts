import { formatSource } from "./code-format-runner";
import type { BlockParser } from "./code-format";
self.onmessage = async (event: MessageEvent<{text:string;parser:BlockParser}>)=>{
  const {text,parser}=event.data;
  try{
    self.postMessage({formatted:await formatSource(text,parser)});
  }catch(error){
    self.postMessage({error:error instanceof SyntaxError?"invalid":"unavailable"});
  }
};
