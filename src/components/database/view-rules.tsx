"use client";

import { useEffect, useRef, useState } from "react";
import {
  ArrowDown,ArrowLeft,ArrowUp,ArrowUpDown,Check,Filter as FilterIcon,
  ListFilter,PaintRoller,Plus,Trash2,X,
} from "lucide-react";
import { Popover,PopoverContent,PopoverTrigger } from "@/components/ui/popover";
import { COLOR_TOKENS } from "@/lib/conditional-format";
import { type ColorRule,type FilterOperator,type ViewConfig } from "@/lib/database-query";
import { isGroup,makeGroup,makeLeaf,type FilterGroup,type FilterLeaf,type FilterNode } from "@/lib/filter-tree-ui";
import { conditionOptions,ConditionValue,FieldPicker,fieldOptions,OrderedRules,RuleAdd,RuleSelect } from "./view-rule-controls";
import { defaultOperator,filterPatch,moveEntry,viewFilterRoot,needsFilterValue } from "@/lib/view-rules";
import { colorRulesToFormatRules } from "./view-settings-model";
import type { DBProperty } from "./database-types";
import { boardGroupProperty } from "./board-groups";

export type RuleType="filter"|"sort"|"color"|"group";
type Input={
  properties:DBProperty[];
  config:ViewConfig;
  locale:string;
  viewType:string;
  onChange:(patch:Partial<ViewConfig>)=>void;
};
type PanelProps=Input & {kind:RuleType; close:()=>void; back?:()=>void};

export function ruleCount(config:ViewConfig,kind:RuleType) {
  return kind==="filter"?viewFilterRoot(config).children.length:
    kind==="sort"?config.sorts?.length??0:
    kind==="color"?config.colorRules?.length??0:
    config.groupByPropertyId?1:0;
}

export function RuleTrigger({kind,...input}:Input & {kind:"filter"|"sort"}) {
  const [open,toggle]=useState(false);
  const zh=input.locale.startsWith("zh");
  const count=ruleCount(input.config,kind);
  const label=kind==="filter"?(zh?"筛选":"Filter"):(zh?"排序":"Sort");
  return <Popover open={open} onOpenChange={toggle}>
    <PopoverTrigger asChild>
      <button type="button" data-testid={kind+"-trigger"} data-active={!!count}
        className="db-tool focus-ring" title={label} aria-label={label}>
        {kind==="filter"?<ListFilter/>:<ArrowUpDown/>}
        {!!count && <i/>}
      </button>
    </PopoverTrigger>
    <PopoverContent align="end" sideOffset={5} className="db-rule-popover scrollbar-thin" aria-label={label}
      onInteractOutside={e=>{
        if(e.target instanceof Element && e.target.closest(".db-rule-options"))e.preventDefault();
      }}>
      <ViewRules {...input} kind={kind} close={()=>toggle(false)}/>
    </PopoverContent>
  </Popover>;
}

function replace<T>(items:readonly T[],index:number,next:T|null) {
  return items.flatMap((item,i)=>i===index?(next===null?[]:[next]):[item]);
}

function Condition({field,properties,rule,change,zh}:{
  field?:DBProperty;
  properties:DBProperty[];
  rule:FilterLeaf;
  change:(rule:FilterLeaf)=>void;
  zh:boolean;
}){
  return <div className="db-rule-condition">
    <RuleSelect label={zh?"筛选属性":"Filter property"} options={fieldOptions(properties)}
      value={field?.id??""} testId="filter-property"
      change={propertyId=>change({...rule,propertyId,op:defaultOperator(properties.find(p=>p.id===propertyId)?.type??""),value:undefined})}/>
    {field && <>
      <RuleSelect label={zh?"筛选条件":"Filter operator"} testId="filter-operator"
        options={conditionOptions(field,zh)} value={rule.op} change={value=>{
          const op=value as FilterOperator;
          change({...rule,op,value:needsFilterValue(op)?rule.value:undefined});
        }}/>
      <ConditionValue key={field.id+rule.op} field={field} operator={rule.op} value={rule.value}
        change={value=>change({...rule,value})} zh={zh}/>
    </>}
  </div>;
}

function Group({root,properties,change,add,zh,level=0,advanced=false}:{
  root:FilterGroup; properties:DBProperty[]; change:(root:FilterGroup)=>void;
  add:(id:string,group:boolean)=>void; zh:boolean; level?:number; advanced?:boolean;
}){
  const nodes=root.children;
  const edit=(i:number,value:FilterNode|null)=>change({...root,children:replace(nodes,i,value)});
  const field=(node:FilterNode)=>!isGroup(node)?properties.find(p=>p.id===node.propertyId):undefined;
  return <div className="db-rule-group" data-nested={!!level}>
    {(advanced || nodes.length>1) && <div className="db-rule-mode">
      <FilterIcon/>{zh?"符合":"Match"}<RuleSelect label={zh?"匹配方式":"Match conditions"}
        options={[{id:"and",name:zh?"所有条件":"all filters"},{id:"or",name:zh?"任一条件":"any filter"}]}
        value={root.op} change={op=>change({...root,op:op==="and"?"and":"or"})}/>
    </div>}
    <OrderedRules zh={zh} ids={nodes.map(c=>c.id)}
      move={(from,to)=>change({...root,children:moveEntry(nodes,from,to)})}
      remove={i=>edit(i,null)} label={i=>field(nodes[i])?.name??(zh?"筛选组":"Filter group")}>
      {i=>{
        const node=nodes[i];
        return isGroup(node)?
          <Group root={node} properties={properties} change={n=>edit(i,n.children.length?n:null)}
            add={add} zh={zh} level={level+1} advanced/>:
          <Condition field={field(node)} properties={properties} change={n=>edit(i,n)} rule={node} zh={zh}/>;
      }}
    </OrderedRules>
    <RuleAdd label={zh?"添加筛选条件":"Add filter"} click={()=>add(root.id,false)}/>
    {level<2 && <RuleAdd label={advanced?(zh?"添加筛选组":"Add filter group"):(zh?"添加高级筛选":"Add advanced filter")}
      click={()=>add(root.id,true)}/>}
  </div>;
}

function addCondition(root:FilterGroup, id:string, rule:FilterNode):FilterGroup {
  return {...root, children:root.id===id?[...root.children,rule]:root.children.map(c=>isGroup(c)?addCondition(c,id,rule):c)};
}

export function ViewRules({kind,properties,config,locale,onChange,viewType,close,back}:PanelProps) {
  const zh=locale.startsWith("zh");
  const root=viewFilterRoot(config);
  const sorts=config.sorts??[];
  const colors=config.colorRules??[];
  const count=ruleCount(config,kind);
  const [adding,setAdding]=useState<{id:string;group:boolean}>();
  const [advanced,setAdvanced]=useState(!!config.filterBuilder);
  const [focusNew,setFocusNew]=useState(false);
  const body=useRef<HTMLDivElement>(null);
  const picker=!!adding || kind==="group" || (!count && kind!=="color");
  const add=(id=root.id,group=false)=>setAdding({id,group});
  const updateColors=(next:ColorRule[])=>onChange({colorRules:next,formatRules:colorRulesToFormatRules(next)});
  const title=kind==="filter"?picker?(zh?"添加筛选条件":"Add filter"):(zh?"筛选条件":"Filters"):
    kind==="sort"?picker?(zh?"新增排序":"New sort"):(zh?"排序":"Sorts"):
    kind==="color"?(zh?"条件颜色":"Conditional color"):(zh?"分组依据":"Group by");
  const board=viewType==="BOARD";
  const groupId=board?boardGroupProperty(properties,config.groupByPropertyId)?.id:config.groupByPropertyId;
  const available=properties.filter(p=>kind==="sort"?!sorts.some(s=>s.propertyId===p.id):
    kind==="group"?(viewType==="TIMELINE"?["STATUS","SELECT"]:["STATUS","SELECT","MULTI_SELECT"]).includes(p.type) ||
      (viewType==="TABLE" && ["TEXT","NUMBER","CHECKBOX","DATE","URL","EMAIL","PHONE"].includes(p.type)):true);
  const previous=adding?()=>setAdding(undefined):back;
  useEffect(()=>{
    if(picker || !focusNew)return;
    const frame=requestAnimationFrame(()=>{
      const values=body.current?.querySelectorAll<HTMLElement>(".db-rule-condition [data-testid=filter-value]");
      values?.[values.length-1]?.focus({preventScroll:true});
      setFocusNew(false);
    });
    return ()=>cancelAnimationFrame(frame);
  },[picker,focusNew]);
  function pick(field:DBProperty){
    if(kind==="group"){
      if(field.id!==groupId)onChange({groupByPropertyId:field.id,groupOrder:undefined,visibleGroups:undefined});
      (back??close)();return;
    }
    if(kind==="filter"){
      const leaf=makeLeaf({propertyId:field.id,op:defaultOperator(field.type)});
      const grouped=adding?.group;
      if(grouped)setAdvanced(true);
      const next=addCondition(root,adding?.id??root.id,grouped?makeGroup("and",[leaf]):leaf);
      onChange(filterPatch(next));
      setFocusNew(true);
    } else if(kind==="sort") {
      onChange({sorts:[...sorts,{propertyId:field.id,direction:"asc"}]});
    } else {
      updateColors([...colors,{propertyId:field.id,operator:"is_not_empty",color:"yellow",target:"row"}]);
    }
    setAdding(undefined);
  }
  const showColors=kind==="color" && !picker;
  return <div className="db-rules" ref={body} onKeyDown={e=>{
    if(e.key==="Escape" && !e.defaultPrevented && !e.nativeEvent.isComposing && adding && !document.querySelector(".db-rule-options[data-state=open]")){
      e.stopPropagation();e.preventDefault();setAdding(undefined);
    }
  }}>
    <div className="db-settings-head">
      {previous && <button type="button" className="db-tool focus-ring" aria-label={zh?"返回":"Back"} onClick={previous}><ArrowLeft/></button>}
      <strong>{title}</strong>
      <button type="button" className="ms-auto db-tool db-panel-close focus-ring" onClick={close} aria-label={zh?"关闭":"Close"}><X/></button>
    </div>
    {picker && <FieldPicker key={kind} properties={available} zh={zh} pick={pick} current={kind==="group"?groupId:undefined}
      label={kind==="sort"?(zh?"排序依据…":"Sort by…"):kind==="filter"?(zh?"筛选依据…":"Filter by…"):(zh?"搜索属性…":"Search for a property…")}
      leading={kind==="group" && !board && <button type="button" className="db-settings-link focus-ring"
        onClick={()=>{onChange({groupByPropertyId:null,groupOrder:undefined,visibleGroups:undefined});(back??close)();}}>
        {zh?"无":"None"}{!groupId && <Check className="ms-auto"/>}
      </button>}
      extra={kind==="filter" && !adding?.group && <>
        <hr/>
        <button type="button" className="db-settings-link focus-ring" onClick={()=>{
          if(!properties.length)return;
          const field=properties[0];
          const leaf=makeLeaf({propertyId:field.id,op:defaultOperator(field.type)});
          onChange(filterPatch(addCondition(root,adding?.id??root.id,makeGroup("and",[leaf]))));
          setAdvanced(true);setAdding(undefined);setFocusNew(true);
        }}><Plus/>{zh?"添加高级筛选":"Add advanced filter"}</button>
      </>}
    />}
    {!picker && kind==="sort" && <>
      <OrderedRules ids={sorts.map(s=>s.propertyId)} zh={zh}
        label={i=>properties.find(p=>p.id===sorts[i].propertyId)?.name??""}
        move={(from,to)=>onChange({sorts:moveEntry(sorts,from,to)})}
        remove={i=>onChange({sorts:sorts.filter((_,k)=>k!==i)})}>
        {i=><div className="db-rule-sort">
          <RuleSelect label={zh?"排序属性":"Sort property"} testId="sort-property"
            options={fieldOptions(properties.filter(p=>p.id===sorts[i].propertyId||available.includes(p)))}
            value={sorts[i].propertyId} change={propertyId=>onChange({sorts:replace(sorts,i,{...sorts[i],propertyId})})}/>
          <RuleSelect label={zh?"排序方向":"Sort direction"} testId="sort-direction"
            options={[{id:"asc",name:zh?"升序":"Ascending",icon:<ArrowUp/>},{id:"desc",name:zh?"降序":"Descending",icon:<ArrowDown/>}]}
            value={sorts[i].direction} change={direction=>onChange({sorts:replace(sorts,i,{...sorts[i],direction:direction==="asc"?"asc":"desc"})})}/>
        </div>}
      </OrderedRules>
      {!!available.length && <RuleAdd label={zh?"添加排序":"Add sort"} click={()=>add()}/>}
    </>}
    {!picker && kind==="filter" && <Group root={root} advanced={advanced || root.children.some(isGroup)}
      properties={properties} change={tree=>onChange(filterPatch(tree))} zh={zh} add={add}/>}
    {showColors && !count && <div className="db-rule-colors">
      <div className="db-color-example" aria-hidden>
        {["blue","yellow","green","orange"].map((color,i)=><div key={color}>
          <span/><i style={{backgroundColor:"var(--tag-"+color+"-bg)"}}/><span style={{width:(27+i*4)+"%"}}/>
        </div>)}
        <PaintRoller/>
      </div>
      <p>{zh?"用颜色区分分类、标记逾期事件或突出显示重要记录。":"Customize page colors to easily distinguish categories, highlight overdue events, and bring clarity to your work."}</p>
      <button type="button" className="db-view-create focus-ring" onClick={()=>add()}>
        <Plus/>{zh?"新建颜色设置":"New color setting"}
      </button>
    </div>}
    {showColors && !!count && <>
      <OrderedRules ids={colors.map((rule,i)=>rule.propertyId+"."+i)} zh={zh}
        label={i=>properties.find(p=>p.id===colors[i].propertyId)?.name??""}
        move={(from,to)=>updateColors(moveEntry(colors,from,to))}
        remove={i=>updateColors(colors.filter((_,k)=>k!==i))}>
        {i=>{
          const rule=colors[i];
          const update=(patch:Partial<ColorRule>)=>updateColors(replace(colors,i,{...rule,...patch}));
          return <div className="db-rule-color">
            <Condition field={properties.find(p=>p.id===rule.propertyId)} properties={properties} zh={zh}
              rule={{id:String(i),propertyId:rule.propertyId,op:rule.operator,value:rule.value}}
              change={leaf=>update({propertyId:leaf.propertyId,operator:leaf.op,value:leaf.value})}/>
            <div className="db-swatch-row">{COLOR_TOKENS.map(c=><button type="button" key={c}
              className="focus-ring" aria-label={(zh?"颜色 ":"Color ")+c} aria-pressed={c===rule.color}
              onClick={()=>update({color:c})} style={{background:"var(--tag-"+c+"-bg)"}}>
              {rule.color===c && <Check/>}
            </button>)}</div>
            <RuleSelect label={zh?"应用于":"Apply color to"} testId="color-rule-target"
              options={[{id:"row",name:zh?"整行":"Entire row"},{id:"cell",name:zh?"单元格":"Cell"}]}
              value={rule.target??"row"} change={target=>update({target:target==="cell"?"cell":"row"})}/>
          </div>;
        }}
      </OrderedRules>
      <RuleAdd label={zh?"新建颜色设置":"New color setting"} click={()=>add()}/>
    </>}
    {count>0 && !picker && <button className="db-settings-link db-rule-clear focus-ring" type="button" onClick={()=>{
      if(kind==="filter")onChange(filterPatch(makeGroup()));
      else if(kind==="sort")onChange({sorts:[]});
      else updateColors([]);
      (back??close)();
    }}><Trash2/>{zh?"全部删除":"Delete all"}</button>}
  </div>;
}
