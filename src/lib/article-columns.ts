/** A column width is a flex weight, independent of the current zoom or pane width. */
export function columnWidth(value:unknown) {
  const width=typeof value==="string"?Number(value):value;
  return typeof width==="number"&&Number.isFinite(width)&&width>0&&width<=10000?width:null;
}

export function columnHtmlAttrs(width:unknown){
  const weight=columnWidth(width);
  return 'class="column" data-column=""'+(weight===null?"":' data-width="'+weight+'" style="flex-grow:'+weight+'"');
}
