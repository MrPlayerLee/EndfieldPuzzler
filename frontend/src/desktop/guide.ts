import type { Box, GridCell } from '../types/puzzle';

export type HitRect = [number, number, number, number, number]; // left, top, right, bottom, piece number

// Each inventory card has a dark square background inside a lighter panel.
// Measure its four edges once from the untouched game frame.
export function slotBounds(image: ImageData, pieces: Box[]): Box[] {
  const centers = pieces.map(([l,t,r,b]) => [(l+r)/2,(t+b)/2]);
  const baseline = image.height * .147;
  const pitches: number[] = [];
  for (const [x,y] of centers) for (const [u,v] of centers) {
    const dx = Math.abs(x-u), dy = Math.abs(y-v);
    const spacing = Math.max(dx,dy);
    if (Math.min(dx,dy) < baseline*.22 && spacing > baseline*.65 && spacing < baseline*1.4)
      pitches.push(spacing);
  }
  const pitch = pitches.length ? pitches.sort((a,b)=>a-b)[Math.floor(pitches.length/2)] : baseline;
  function brightness(x:number,y:number) {
    x = Math.max(0,Math.min(image.width-1,Math.round(x)));
    y = Math.max(0,Math.min(image.height-1,Math.round(y)));
    const i=(y*image.width+x)*4;
    return (image.data[i]+2*image.data[i+1]+image.data[i+2])/4;
  }
  return centers.map(([cx,cy]) => {
    function edge(horizontal:boolean, sign:number) {
      const center = horizontal ? cx : cy;
      const expected = center+sign*pitch*.452;
      let best = Math.round(expected), bestScore = 5;
      const step = Math.max(2,Math.round(pitch*.016));
      for (let d=Math.floor(pitch*.32);d<=Math.ceil(pitch*.58);d++) {
        const pos=Math.round(center+sign*d);
        const differences=[];
        for (let k=-4;k<=4;k++) {
          const across=(horizontal?cy:cx)+k*pitch*.058;
          const sample=(along:number)=> horizontal ? brightness(along,across) : brightness(across,along);
          differences.push(sample(pos+sign*step)-sample(pos-sign*step));
        }
        differences.sort((a,b)=>a-b);
        const score=differences[4] - Math.abs(pos-expected)*.30;
        if (score>bestScore) { bestScore=score; best=pos; }
      }
      return best;
    }
    return [Math.max(0,edge(true,-1)), Math.max(0,edge(false,-1)),
      Math.min(image.width,edge(true,1)), Math.min(image.height,edge(false,1))];
  });
}

export function drawGuide(image: ImageData, grid: GridCell[][], bounds: Box, slots: Box[], ids: string[]) {
  const canvas = document.createElement('canvas');
  canvas.width=image.width; canvas.height=image.height;
  const ctx=canvas.getContext('2d')!;
  const palette = ids.length === 2 ? ['#ff3f35','#375bff'] :
    ['#ff3f35','#48d836','#375bff','#ffba2c','#cd6bff','#32cecf','#ff76b8'];
  const color = (i:number) => palette[i] ?? `hsl(${(i*137.508)%360} 85% 60%)`;
  const hits:HitRect[]=[];
  const dx=(bounds[2]-bounds[0])/grid[0].length, dy=(bounds[3]-bounds[1])/grid.length;
  const x=(c:number)=>Math.round(bounds[0]+c*dx), y=(r:number)=>Math.round(bounds[1]+r*dy);
  const line=Math.max(2,Math.round(Math.min(dx,dy)*.045));
  grid.forEach((row,r)=>row.forEach((cell,c)=>{
    if (!cell.pieceId) return;
    const i=ids.indexOf(cell.pieceId);
    const l=x(c), t=y(r), w=x(c+1)-l, h=y(r+1)-t;
    hits.push([l,t,l+w,t+h,i+1]);
    ctx.fillStyle=color(i);
    ctx.globalAlpha=.38;
    ctx.fillRect(l+1,t+1,w-2,h-2);
    ctx.globalAlpha=1;
    if (grid[r-1]?.[c]?.pieceId!==cell.pieceId) ctx.fillRect(l,t,w,line);
    if (grid[r+1]?.[c]?.pieceId!==cell.pieceId) ctx.fillRect(l,t+h-line,w,line);
    if (row[c-1]?.pieceId!==cell.pieceId) ctx.fillRect(l,t,line,h);
    if (row[c+1]?.pieceId!==cell.pieceId) ctx.fillRect(l+w-line,t,line,h);
  }));
  slots.forEach(([l,t,r,b],i)=>{
    const side=Math.min(r-l,b-t), stroke=Math.max(2,Math.round(side*.024));
    hits.push([l,t,r,b,i+1]);
    ctx.strokeStyle=ctx.fillStyle=color(i);
    ctx.lineWidth=stroke;
    ctx.strokeRect(l+stroke/2,t+stroke/2,r-l-stroke,b-t-stroke);
    ctx.font=`bold ${Math.round(side*.15)}px "Segoe UI", sans-serif`;
    ctx.textAlign='right'; ctx.textBaseline='top';
    ctx.fillText(String(i+1),r-2*stroke,t+2*stroke);
  });
  return { rgba:ctx.getImageData(0,0,image.width,image.height).data, hits };
}
