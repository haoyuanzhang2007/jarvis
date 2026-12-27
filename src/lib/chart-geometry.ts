/** Plot dimensions are expressed in CSS pixels. Zero is always in the
 * domain, including when all the recorded amounts are negative. */
export function chartDomain(values: readonly (number | null)[], ticks = 4, integer = false) {
  let min = 0, max = 0;
  for (const value of values) {
    if (value == null || !Number.isFinite(value)) continue;
    min = Math.min(min, value);
    max = Math.max(max, value);
  }
  if (min === max) max = 1;
  const step = (max - min) / Math.max(2,ticks);
  const magnitude = 10 ** Math.floor(Math.log10(step));
  const factor = [1, 2, 2.5, 5, 10].find(f => f*magnitude >= step) ?? 10;
  const increment = integer ? Math.max(1,Math.ceil(factor*magnitude)) : factor*magnitude;
  const from = Math.floor(min/increment);
  const to = Math.ceil(max/increment);
  const stop = (i:number) => Number((i*increment).toPrecision(12));
  const lo = stop(from), hi = stop(to);
  const marks = Array.from({length: to-from+1},(_,i)=>stop(from+i));
  return {lo,hi,marks,ratio:(v:number) => (v-lo)/(hi-lo)};
}

type Dot = {x:number; y:number};
export function chartPath(points:Dot[], smooth:boolean) {
  if (points.length===0) return "";
  let d = `M ${points[0].x} ${points[0].y}`;
  for (let i=1;i<points.length;i++) {
    const p = points[i-1];
    const q = points[i];
    const mid = (p.x+q.x)/2;
    d += smooth ? ` C ${mid} ${p.y} ${mid} ${q.y} ${q.x} ${q.y}` : ` L ${q.x} ${q.y}`;
  }
  return d;
}

export function ringArc(start:number, end:number, radius:number, inner:number) {
  const xy = (t:number, r:number) => [r * Math.sin(2*Math.PI*t),-r*Math.cos(2*Math.PI*t)].join(" ");
  if (end <= start || radius <= inner) return "";
  // Two arcs per boundary also represent a 100% category without a seam.
  const arc = (a:number,b:number,r:number) => {
    const turn = a < b ? 1 : 0;
    return `${xy(a,r)} A ${r} ${r} 0 0 ${turn} ${xy((a+b)/2,r)} A ${r} ${r} 0 0 ${turn} ${xy(b,r)}`;
  };
  return `M ${arc(start,end,radius)} L ${inner ? arc(end,start,inner) : "0 0"} Z`;
}

export function ellipsize(label:string,width:number,size=12) {
  if (width<=0) return "";
  let total = 0, result = "";
  for (const letter of label) {
    total += size * (/[\u2e80-\u9fff\uf900-\ufaff]|[\u{10000}-\u{10ffff}]/u.test(letter) ? 1 : .57);
    if (total>width) return width < 14 ? "" : Array.from(result).slice(0,-1).join("")+"…";
    result += letter;
  }
  return result;
}
