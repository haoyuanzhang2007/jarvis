import {createImportSession,type ImportRequest} from "./archive";

const session=createImportSession(reply=>self.postMessage(reply));
self.onmessage=(event:MessageEvent<ImportRequest>)=>{void session(event.data)};
