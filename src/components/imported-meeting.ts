// A user-initiated summary may cross one client navigation in this window.
// Nothing in an imported file, a page URL or persisted content can request it.
let request:{pageId:string;blockId:string;until:number}|undefined;

export function requestImportedSummary(pageId:string,blockId:string){
  request={pageId,blockId,until:Date.now()+60_000};
}

export function takeImportedSummary(pageId:string,blockId:string){
  if(!request||request.pageId!==pageId||request.blockId!==blockId)return false;
  const valid=request.until>Date.now();
  request=undefined;
  return valid;
}
