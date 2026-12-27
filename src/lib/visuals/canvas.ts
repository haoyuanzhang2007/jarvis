/** Only primitive drawing operations. No remote images, data export or
 * contexts from outside the preview. Batches avoid a WASM call per vertex. */
const draw=new Set("moveTo lineTo closePath beginPath fill stroke arc ellipse rect roundRect arcTo bezierCurveTo quadraticCurveTo clearRect fillRect strokeRect save restore fillText strokeText rotate scale translate transform setTransform resetTransform clip".split(" "));
const props=new Set("fillStyle strokeStyle lineWidth lineCap lineJoin lineDashOffset globalAlpha globalCompositeOperation font textAlign textBaseline shadowOffsetX shadowOffsetY shadowBlur shadowColor miterLimit imageSmoothingEnabled".split(" "));
type Drawing={depth:number;gradients:Map<number,CanvasGradient>};
const drawings=new WeakMap<HTMLCanvasElement,Drawing>();
const primitive=(arg:unknown)=>typeof arg==="boolean"||typeof arg==="string"&&arg.length<2048||typeof arg==="number"&&Number.isFinite(arg)&&Math.abs(arg)<=1e7;

export function paint(canvas:HTMLCanvasElement,items:unknown[],charge:(n:number)=>void){
  const ctx=canvas.getContext("2d");
  if(!ctx||items.length>180)return;
  const state=drawings.get(canvas)??{depth:0,gradients:new Map<number,CanvasGradient>()};
  drawings.set(canvas,state);
  for(const entry of items){
    if(!Array.isArray(entry)||typeof entry[0]!=="string"||entry.length>10)continue;
    const [name,...args]=entry;
    charge(1);
    if(name==="setLineDash"){
      if(Array.isArray(args[0])&&args[0].length<=24&&args[0].every((x:unknown)=>typeof x==="number"&&x>=0&&x<8192))ctx.setLineDash(args[0]);
    }else if(props.has(name)){
      const raw=args[0];
      if((name==="fillStyle"||name==="strokeStyle")&&typeof raw==="object"&&raw){
        const gradient=state.gradients.get(raw.__gradient);
        if(gradient)ctx[name]=gradient;
      }else if(primitive(raw)){
        if(name==="shadowBlur"&&!(Number(raw)<=20))continue;
        if(name==="font"&&(typeof raw!=="string"||raw.length>190||/url\s*\(/i.test(raw)))continue;
        Reflect.set(ctx,name,raw);
      }
    }else if(args.every(primitive)){
      if(draw.has(name)){
        if(name==="save"){if(state.depth>=64)continue;state.depth++}
        if(name==="restore"){if(state.depth<=0)continue;state.depth--}
        if(name==="fill"||name==="stroke"||name==="clip")charge(6);
        Reflect.apply(Reflect.get(ctx,name),ctx,args);
      }else if(name==="createLinearGradient"||name==="createRadialGradient"){
        const [id,...coords]=args;
        if(Number.isInteger(id)&&id>=0&&id<32)state.gradients.set(id,Reflect.apply(ctx[name],ctx,coords));
      }else if(name==="addColorStop"&&args.length===3)state.gradients.get(args[0])?.addColorStop(args[1],args[2]);
    }
  }
}
