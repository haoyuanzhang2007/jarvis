import {createParser} from "@openuidev/lang-core";
import schema from "./schema.json";
import {inspectOpenUI,openUIProgram} from "./spec";

/** No React, callback execution, network or model invocation. */
export function checkOpenUI(source:string){
  const reason=inspectOpenUI(source);
  if(reason)return {ok:false,issues:[reason==="complex"?"Use a smaller drawing without generated lists.":"Use local components, arithmetic and @Set only."]};
  try{
    const parser=createParser(schema as Parameters<typeof createParser>[0],"Col");
    const result=parser.parse(openUIProgram(source));
    const issues=[
      ...result.meta.errors.filter(error=>error.severity!=="warning").map(error=>error.message),
      ...result.meta.unresolved.map(name=>"Undefined binding: "+name)
    ];
    if(!result.root||!/^root\s*=\s*Col\s*\(/m.test(source))issues.unshift("Start with root = Col([children])");
    return {ok:!issues.length,issues:issues.slice(0,4).map(message=>message.slice(0,240))};
  }catch{return {ok:false,issues:["Check the OpenUI syntax, quotes and brackets."]}}
}
