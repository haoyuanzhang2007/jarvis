import { describe, expect, it } from "vitest";
import { createFormDraft, finalizeFormSchema } from "./form-builder";
import { defaultAnswers, parseFormSchema, toRowValues, validateSubmission, visibleAnswerFields } from "./form-view";
import { placeQuestion, removeQuestion, showQuestion } from "./form-questions";
import { publicQuestions } from "./public-questions";

const options = [{id:"yes", name:"Yes"}, {id:"no", name:"No"}];
const columns = [
  { id: "a", name: "More", type: "STATUS", config:{options} },
  { id: "b", name: "Topics", type: "MULTI_SELECT", config:{options} },
  { id: "c", name: "Please explain", type: "TEXT", config: {} },
  { id: "d", name: "Member", type: "PEOPLE", config: {} },
  { id: "e", name: "Email", type: "EMAIL", config: {} },
];
const config = {
  title: "Feedback", accepting: true, allowAnother: false, buttonColor: "green",
  confirmationTitle: "Got it", icon:"📔",cover:"/covers/coast.svg",
  fields:[
    {propertyId:"a",label:"More",syncName:true,default:{optionId:"no"}},
    {propertyId:"b",label:"Topics",maxSelections:1,dropdown:true,required:true,showIf:{propertyId:"a",optionId:"yes"}},
    {propertyId:"c",label:"Please explain",help:"How?",longAnswer:true,showIf:{propertyId:"b",optionId:"yes"},default:{text:"starter"}},
    {propertyId:"d",label:"Team",maxSelections:1},
  ],
};
const build = () => createFormDraft(columns,config,{id:"form",databaseId:"db"});
const visible = (answers: unknown) => visibleAnswerFields(build(),answers).map(f => f.propertyId);
const yes = {optionId:"yes"};
const multi = {optionIds:["yes"]};
describe("desktop form questions", () => {
  it("round trips presentation, question settings and conditional answers", () => {
    const stored = parseFormSchema(finalizeFormSchema(build()));
    expect(stored).toMatchObject({ ...config, fields: expect.any(Array) });
    expect(stored.fields.slice(0,4)).toMatchObject(config.fields);
    expect(stored.fields[4].hidden).toBe(true);
  });
  it("syncs bound labels only", () => {
    const draft = createFormDraft(columns.map(p => ({...p, name: "New " + p.name})),config,{id:"form",databaseId:"db"});
    expect(draft.fields[0].label).toBe("New More");
    expect(draft.fields[1].label).toBe("Topics");
  });
  it("refuses cyclic or forward conditions even with forged input", () => {
    const schema=build();
    schema.fields[0].showIf = {propertyId:"b",optionId:"yes"};
    expect(visibleAnswerFields(schema,{a:yes,b:multi}).map(f => f.propertyId)).toEqual(["d"]);
    expect(visible({b:multi,c:{text:"orphan"}})).toEqual(["a","d"]);
    expect(visible({a:yes})).toEqual(["a","b","d"]);
    expect(visible({a:yes,b:multi})).toEqual(["a","b","c","d"]);
  });
  it("only materializes active defaults and required flags", () => {
    expect(defaultAnswers(build())).toEqual({a:{optionId:"no"}});
    expect(validateSubmission(build(),{})).toEqual({ok:true});
    expect(validateSubmission(build(),{a:yes}).ok).toBe(false);
    expect(toRowValues(build(),{b:multi,c:{text:"hidden"}})).toEqual([{propertyId:"a",value:{optionId:"no"}}]);
    expect(toRowValues(build(),{a:yes,b:multi})).toContainEqual({propertyId:"c",value:{text:"starter"}});
  });
  it("enforces server-side selection limits and value shape including defaults", () => {
    for (const answers of [
      {a:yes,b:{optionIds:["yes","no"]}}, {a:yes,b:{names:["yes"]}}, {d:{names:["One","Two"]}},
      {a:{optionId:"nope"}}, {a:yes,b:{optionIds:[3]}}, {a:yes,b:multi,c:{number:5}},
    ]) expect(validateSubmission(build(),answers).ok).toBe(false);
    expect(validateSubmission(build(),{a:yes,b:multi,d:{names:["One"]}})).toEqual({ok:true});
  });
  it("does not reorder across a dependency and restores removed properties without a dead rule", () => {
    const form=build();
    expect(placeQuestion(form,"a","c")).toBeNull();
    expect(placeQuestion(form,"d","a")?.fields.map(f => f.propertyId)).toEqual(["d","a","b","c","e"]);
    const removed=removeQuestion(form,"a");
    expect(removed.fields.filter(f => !f.hidden).map(f=>f.propertyId)).toEqual(["d"]);
    expect(showQuestion(removed,"b").fields.at(-1)).toMatchObject({propertyId:"b",hidden:false});
    expect(showQuestion(removed,"b").fields.at(-1)?.showIf).toBeUndefined();
  });
  it("rejects malformed options, colors, conditions, icons and covers", () => {
    const parsed=parseFormSchema({buttonColor:"rgb(1,2,3)",icon:"file:///tmp/a.png",cover:"javascript:void(0)",
      fields:[{propertyId:"q", required:true, showIf:{optionId:"missing"}, maxSelections:-3}]});
    expect(parsed).toEqual({id:"",databaseId:"",title:"",accepting:true,
      fields:[{propertyId:"q",label:"Value",hidden:true,required:false}]});
  });
  it("does not serialize private question metadata or hidden defaults on a form link", () => {
    const form=build();
    form.fields[4].default={ text:"secret" };
    const safe=publicQuestions(columns.map(p => ({...p,config:{...p.config, default:"secret",workspace:"secret"}})),form);
    expect(JSON.stringify(safe)).not.toContain("secret");
    expect(safe.properties.map(p => p.id)).toEqual(["a","b","c"]);
    expect(safe.config.fields.map(f => f.propertyId)).toEqual(["a","b","c"]);
    expect(safe.config.databaseId).toBe("");
    expect(publicQuestions(columns,{...form,accepting:false}).properties).toEqual([]);
  });
});

