import {makeVisual,type VisualKind} from "./spec";

export function visualExample(kind:Exclude<VisualKind,"database">,zh:boolean){
  if(kind==="html")return makeVisual(kind,`<style>
body{margin:0;padding:clamp(12px,3vw,18px);font:14px system-ui,sans-serif;color:light-dark(#25334a,#e6eef8);background:light-dark(#f3f7fc,#192639)}
h2{font-size:17px;margin:0 0 4px}
canvas{width:100%;display:block}
footer{display:grid;grid-template-columns:auto auto minmax(64px,1fr) 48px;align-items:center;gap:8px}
label,button,output{white-space:nowrap}
input{appearance:none;-webkit-appearance:none;min-width:0;margin:0;width:100%;height:28px;accent-color:#2874d1;background:transparent}
input::-webkit-slider-runnable-track{height:5px;border-radius:4px;background:light-dark(#baccdf,#4a6586)}
input::-webkit-slider-thumb{-webkit-appearance:none;appearance:none;width:16px;height:16px;margin-top:-5.5px;background:light-dark(#2063c2,#68adfa);border-radius:50%}
button{font:inherit;min-width:68px;color:inherit;padding:5px 12px;border:1px solid light-dark(#bccadd,#4a6586);background:light-dark(#fff,#20334d);border-radius:7px}
output{font-variant-numeric:tabular-nums;text-align:right}
@media(max-width:360px){
 footer{grid-template-columns:auto minmax(0,1fr) auto;row-gap:2px}
 label{grid-row:1;grid-column:1/3}
 output{grid-row:1;grid-column:3}
 button{grid-row:2;grid-column:1}
 input{grid-row:2;grid-column:2/4}
}
</style>
<h2>${zh?"波的频率":"Wave frequency"}</h2>
<canvas id="wave" width="720" height="224"></canvas>
<footer>
  <button id="pause">${zh?"暂停":"Pause"}</button>
  <label for="rate">${zh?"频率":"Frequency"}</label>
  <input id="rate" type="range" min="1" max="6" step="0.5" value="2">
  <output id="hz">2 Hz</output>
</footer>
<script>
const ctx=document.getElementById("wave").getContext("2d");
const rate=document.getElementById("rate"), label=document.getElementById("hz");
const play=document.getElementById("pause");
const motion=matchMedia("(prefers-reduced-motion: reduce)");
let t=0, prev=0, frame=0, paused=motion.matches;
function draw(ms){
  if(!paused && prev)t+=Math.min(ms-prev,50)/1000; prev=ms;
  const f=Number(rate.value); label.textContent=f+" Hz";
  ctx.clearRect(0,0,720,224);
  ctx.lineWidth=1;ctx.strokeStyle="rgba(125,150,176,.32)";
  ctx.beginPath();
  for(let i=0;i<=12;i++){ctx.moveTo(60*i,16);ctx.lineTo(60*i,208)}
  ctx.moveTo(0,112);ctx.lineTo(720,112);ctx.stroke();
  ctx.beginPath();ctx.strokeStyle="#3582e0";ctx.lineWidth=4;
  for(let x=0;x<=720;x+=3)ctx.lineTo(x,112-78*Math.sin(2*Math.PI*f*(x/720-t)));
  ctx.stroke();
  if(!paused)frame=requestAnimationFrame(draw);
}
function setPaused(value){
  cancelAnimationFrame(frame);
  paused=value;prev=0;play.textContent=paused?"${zh?"播放":"Play"}":"${zh?"暂停":"Pause"}";
  if(paused)draw(0);else frame=requestAnimationFrame(draw);
}
play.addEventListener("click",()=>setPaused(!paused));
rate.addEventListener("input",()=>{if(paused)draw(0)});
motion.addEventListener("change",event=>{if(event.matches)setPaused(true)});
setPaused(paused);
</script>`);
  if(kind==="mermaid")return makeVisual(kind,zh?"flowchart LR\n  input[输入] --> model[模型]\n  model --> output[输出]\n  output -.反馈.-> model":"flowchart LR\n  Input --> Model --> Output\n  Output -.Feedback.-> Model");
  if(kind==="svg")return makeVisual(kind,`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 162" role="img">
  <title>${zh?"行星轨道":"Orbit"}</title>
  <rect width="480" height="162" rx="8" fill="#15273e"/>
  <g transform="translate(240 81)">
    <ellipse rx="159" ry="57" stroke="#8194aa" stroke-dasharray="3 6" fill="none"/>
    <circle r="23" fill="#ffcf77"/>
    <circle r="10" fill="#75e3dc">
      <animateMotion dur="7s" repeatCount="indefinite" path="M159,0 A159,57 0 1,1 -159,0 A159,57 0 1,1 159,0"/>
    </circle>
  </g>
</svg>`);
  return makeVisual(kind,`root = Col([Title("${zh?"线性函数":"Linear function"}", "md"), plot, equation, control, hint])
$slope = 1
plot = Svg([grid, axis, graph, dot, SvgText("x", 304, 112, 11, "muted"), SvgText("y", 140, 17, 11, "muted")], "0 0 320 196", "${zh?"斜率可调的过原点直线":"Line through the origin with adjustable slope"}")
grid = Path("M20 38 H300 M20 68 H300 M20 128 H300 M20 158 H300 M60 18 V178 M100 18 V178 M140 18 V178 M180 18 V178 M220 18 V178 M260 18 V178", "none", "#d3d9df", 0.5)
axis = Path("M20 98 H300 M140 18 V178", "none", "muted", 1)
graph = Line(20, 98 + $slope * 90, 300, 98 - $slope * 120, "#2672d8", 2.5)
dot = Circle(220, 98 - $slope * 60, 4, "#2672d8")
equation = Text("y = " + $slope + "x")
control = Slider($slope, -1.25, 1.25, 0.25, "${zh?"斜率":"Slope"}")
hint = Caption("${zh?"拖动滑块观察斜率变化。":"Move the slider to change the slope."}")`);
}

export function chartExample(zh:boolean) {
 return makeVisual("openui",`root = Col([Title("${zh?"季度变化":"Quarterly change"}", "md"), switcher, chart])
$kind = "bar"
switcher = SegmentedControl($kind, ["bar", "line", "area"])
rows = [{q: "Q1", A: 24, B: 19}, {q: "Q2", A: 37, B: 26}, {q: "Q3", A: 32, B: 39}, {q: "Q4", A: 49, B: 41}]
chart = Chart($kind, rows, "q", ["A","B"])`);
}

