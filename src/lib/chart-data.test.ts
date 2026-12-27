import { describe, expect, it } from "vitest";
import { applyView, parseViewConfig, type QueryProperty, type QueryRow } from "./database-query";
import { chartOptions } from "./chart-options";
import { buildPlot, type PlotRequest } from "./chart-data";
import { bucketDay } from "./chart-categories";

const options = [{id:"a",name:"New",color:"blue"},{id:"b",name:"Done",color:"green"},{id:"c",name:"Review",color:"orange"}];
const properties: QueryProperty[] = [
  { id: "name", name: "Name", type: "TEXT", config: { primary:true } },
  { id: "state", name: "Status", type: "STATUS", config: {options} },
  { id: "tags", name: "Tags", type: "MULTI_SELECT", config: {options} },
  { id: "due", name: "Due", type: "DATE", config: null },
  { id: "amount", name: "Amount", type: "NUMBER", config: null },
];
function row(id:string, state:string, amount:number, due:string, tags:string[] = []): QueryRow {
  return { id, title: "Row " + id, icon:null, propertyValues:[
    {propertyId:"state",value:{optionId:state}},
    {propertyId:"tags",value:{optionIds:tags}},
    {propertyId:"amount",value:{number:amount}},
    {propertyId:"due",value:{start:due}},
  ] };
}
const rows = [row("1","a",12,"2026-06-30",["a","b","b"]), row("2","b",-2,"2026-07-01",["b"]),
  row("3","a",4,"2026-07-03"), row("4","",5,"")];
const plot = (more:Partial<PlotRequest<QueryRow>>) => buildPlot({properties,rows,locale:"en",weekStart:1,kind:"vertical",options:{},...more});

describe("database chart data and live drilldowns", () => {
  it("reads amounts for sums, including negatives, counts and empty categories", () => {
    const p = plot({aggregate:"sum",options:{value:"amount"}});
    expect(p.data.map(c => [c.label,c.points[0].value])).toEqual([["New",16],["Done",-2],["Review",null],["Empty",5]]);
    expect(p.total.value).toBe(19);
    expect(plot({options:{omitEmpty:true,omitZeros:true}}).data.map(c => c.points[0].value)).toEqual([2,1]);
    expect(plot({kind:"number",aggregate:"average",options:{value:"amount"}}).total.value).toBe(4.75);
  });
  it("keeps legend colors stable across sorts and charts that omit a zero-value category", () => {
    const before = plot({options:{palette:"colorful"}});
    const after = plot({kind:"donut",options:{palette:"colorful",sort:"descending"}});
    for (const bucket of after.palette) expect(before.palette.find(item => item.key===bucket.key)?.hue).toBe(bucket.hue);
  });
  it("keeps a saved breakdown live and combines it with a regular view filter", () => {
    const point = plot({options:{axis:"state",split:"tags"}}).data[0].points.find(p => p.key==="b")!;
    expect(point.value).toBe(1);
    const result = parseViewConfig({breakdown:point.filter});
    const newer = [...rows,row("5","a",20,"2027-01-04",["b","c"])];
    expect(applyView(newer,properties,result).rows.map(r=>r.id)).toEqual(["1","5"]);
    expect(applyView(newer,properties,{...result,filters:[{propertyId:"amount",operator:"gt",value:"15"}]}).rows.map(r=>r.id)).toEqual(["5"]);
    expect(applyView(newer,properties.filter(p=>p.id!=="tags"),result).rows).toEqual([]);
  });
  it("uses a distinct membership per tag and per cumulative drilldown", () => {
    const p = plot({options:{axis:"tags",sort:"ascending",cumulative:true,omitZeros:true,omitEmpty:true}});
    expect(p.running).toBe(true);
    expect(p.data.map(c=>c.points[0].value)).toEqual([2,2]);
    expect(applyView(rows,properties,{breakdown:p.data[1].points[0].filter}).rows.map(r=>r.id)).toEqual(["1","2"]);
    expect(plot({options:{axis:"tags",omitEmpty:true,hidden:["a"]}}).total.value).toBe(2);
  });
  it("groups dates by the selected week and quarter and saves the same buckets", () => {
    expect(bucketDay("2026-07-01","week",1)).toBe("2026-06-29");
    expect(bucketDay("2026-07-01","quarter",1)).toBe("2026 Q3");
    expect(bucketDay("2026-02-29","day",1)).toBe("");
    const p = plot({options:{axis:"due",period:"month",omitEmpty:true,sort:"ascending",cumulative:true}});
    expect(p.data.map(c=>c.points[0].value)).toEqual([1,3]);
    expect(applyView(rows,properties,{breakdown:p.data[1].points[0].filter}).rows).toEqual(rows.slice(0,3));
  });
  it("normalizes presentation settings and guards group limits", () => {
    expect(chartOptions({palette:"url(test)",axis:"__proto__",split:"a",hidden:["a","a",1],height:"huge"})).toEqual({split:"a",hidden:["a"]});
    expect(parseViewConfig({breakdown:{tests:[]}})).not.toHaveProperty("breakdown");
    const large = plot({rows:Array.from({length:221},(_,i)=>row(String(i),"a",i,"")),options:{axis:"name"}});
    expect(large.truncated).toBe(true);
    expect(large.data).toHaveLength(200);
  });
});
