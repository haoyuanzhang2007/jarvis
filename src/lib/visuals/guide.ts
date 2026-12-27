import { MATH_INSTRUCTIONS } from "@/lib/math-instructions";
import {chartExample,visualExample} from "./examples";
import {visualMarkdown,makeVisual} from "./spec";

// Apply the same teaching policy to the final chat answer and the Markdown
// passed to page tools. It grants no extra write permission. This is Jarvis's
// own instruction, based on the public Intelligent UI design articles.
const demo=[
  "```openui",
  'root = Col([control, drawing, result])',
  '$t = 2',
  'control = Slider($t, 0, 10, 1, "Time (s)")',
  'drawing = Svg([Line(12,24,268,24,"muted",1), Circle(12 + 25 * $t,24,7,"#2672d8")], "0 0 280 48", "Position as time changes")',
  'result = Text("Distance = " + (5 * $t) + " m")',
  "```",
].join("\n");

export function visualInstructions(target:"chat"|"workspace"|"selection",hasGuide=target!=="selection"){
  return [
    "Use Intelligent UI proactively in your answers. Choose the format that best helps the user understand or do something. They do not need to ask for a diagram.",
    "For slides, lessons, reports, mechanisms, quantitative comparisons or what-if questions, default to an inline interactive visual where it teaches a relationship. Put it beside the idea it explains. For a long lesson use distinct visuals for distinct concepts. Let the user change a real parameter, explore steps, compare cases or test a prediction. Say what to try and what to notice in one sentence. Include the key takeaway in readable text.",
    target==="workspace"?
      "In a requested page or report, put the actual visual fences INSIDE the Markdown sent to create_page or edit_page, surrounded by headings and explanatory text. For a conversation, put them in the final answer. Never write just to show a visual. After a successful page edit, briefly say what to try on the page.":
      target==="selection"?"Use visuals in explanatory chat answers. Preserve the requested format for inline replacements.":"Put the visual directly in the chat answer.",
    "Ground inputs and conclusions in the supplied material. Label illustrative data, use units and readable labels in the user's language. Avoid decoration, invented data, redundant panels and unnecessary controls. Honor text-only requests. Skip interactive visuals for simple facts, rewrites, confirmations or when interaction adds little.",
    "Preferred syntax is a standalone fenced openui block in Markdown. Start with root = Col([...]) and stream the control early. One assignment per line, $state initialized once, named expressions, double-quoted strings. Use only local bindings. Give each Svg a short descriptive third argument in the user's language so the drawing appears during streaming. Adapt this example to the subject:",
    demo,
    'Use @Round(number, 2) for decimal results, @Abs(x), @Pow(x, 2) or x*x for squares. No JavaScript inside openui. Other components: Chart("bar", [{q:"A",v:3},{q:"B",v:7}], "q", ["v"]), SegmentedControl($mode, ["A","B"]), Button("Next", @Set($step, ($step + 1) % 3)), Caption("…").',
    MATH_INSTRUCTIONS,
    "For a typeset document, use one fenced latex block with a complete, self-contained \\documentclass through \\end{document} source. A standalone TikZ picture can use a tikz fence. These render in both chat and saved pages. Use local XeLaTeX, amsmath, and xeCJK with PingFang SC for Chinese. Avoid shell commands, external files and remote assets. When explaining source code, keep examples as code.",
    "Use mermaid-live for flow diagrams, svg-live for vector illustrations. For a custom animation or simulation use html-live with responsive inline CSS, self-contained HTML, simple DOM events and optional 2D canvas JavaScript. No imports, network, URLs, navigation, private data or external actions. No wrappers around fences. Keep each compact.",
    ...(hasGuide?["For live workspace data use get_database_schema, then visual_guide with kind database. Use database-live with exact database and field IDs. For a saved filtered view include its viewId and name the scope. For a selection, transient search, snapshot or derived series use openui and label the scope."]:[]),
    ...(hasGuide?["Use visual_guide for more syntax, working examples or an OpenUI check before a complex page write."]:[]),
  ].join("\n");
}

export function visualGuide(kind:string){
  if(kind==="database")return {
    syntax:"A standalone database-live Markdown fence with one JSON object. Use the exact databaseId and property IDs from get_database_schema. Use in a chat answer or in Markdown sent to page tools.",
    sample:visualMarkdown(makeVisual("database",JSON.stringify({databaseId:"DATABASE_ID",chart:"vertical",axis:"STATUS_FIELD_ID",value:"NUMBER_FIELD_ID",aggregate:"sum",labels:true}))),
    notes:"All live rows by default. Include viewId from this database to follow the saved filters of a view. Verify with query_database_view scope=all. A form counts only its responses. Supported filters use the same field types as axes. Never omit viewId to work around a broken filter. No transient search or manual selection. No HTML, URLs or row contents. Set chart to vertical, bar, line, donut, pie or number. For counts omit value and set aggregate=count. Otherwise value must be a NUMBER property. Use sum, average, min, max or median. Axis and optional split are property IDs (TEXT, STATUS, SELECT, MULTI_SELECT, CHECKBOX, DATE, NUMBER). Split requires a line or bar chart and a different property. Optional period day/week/month/quarter/year for dates. Optional sort highest/lowest/ascending/descending. Never invent IDs.",
  };
  const sample=kind==="chart"?chartExample(false):visualExample(kind==="html"||kind==="svg"||kind==="mermaid"?kind:"openui",false);
  return {
    syntax:"Surround with blank lines, no indentation. Use the fence in an answer or a Markdown tool argument. Ordinary html and svg fences are code samples on a page.",
    sample:visualMarkdown(sample),
    notes:kind==="html"?
    "Local HTML only. Use getElementById/querySelector, textContent, value, checked, style, classList, addEventListener, requestAnimationFrame, setTimeout and canvas.getContext('2d'). No remote assets, modules, fetch, storage, dialogs or access to other pages. Stack labeled controls at 280px width. Include pause/reset and stop scheduling frames while paused. Honor matchMedia('(prefers-reduced-motion: reduce)').matches.":
    'OpenUI root must be Col([children]). Text(string), Title(string, "md"), Row([children]), Slider($name,min,max,step,label), Checkbox($flag,label), SegmentedControl($key, ["A","B"]), Button(label,@Set($key,value)), Chart("line"|"bar"|"area",arrayOfObjects,xKey,["yKey"]), Svg([shapes],"0 0 300 160","Short description"), Rect(x,y,width,height,fill), Line(x1,y1,x2,y2,stroke,width), Circle(cx,cy,r,fill), Path(d,fill,stroke,width), SvgText(text,x,y,size,color). Use simple arithmetic and condition ? value : other. Avoid loops, generated arrays and outside actions. Prefer html-live for complex logic.',
  };
}
