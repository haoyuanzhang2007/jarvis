// Keep server validation independent of React, CSS and chart dependencies.
// Run after updating the pinned @openuidev packages.
import { writeFile } from "node:fs/promises";
import { library } from "@openuidev/intelligent-ui-library";
const subset=library.extend({components:{remove:["Image","YouTube","Link","HtmlView","Markdown"]}});
const file=new URL("../../src/lib/visuals/schema.json",import.meta.url);
await writeFile(file,JSON.stringify(subset.toJSONSchema(),(key,value)=>key==="description"?undefined:value)+"\n");
