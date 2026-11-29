import assert from 'node:assert/strict';
import { drawGuide, slotBounds } from '../../frontend/src/desktop/guide';
import { mapParser } from '../../frontend/src/core/mapParser';
import { solvePuzzle } from '../../frontend/src/core/solver';
import type { Box, CellDetection, PuzzleData } from '../../frontend/src/types/puzzle';

// The only mocked dependency here is the canvas drawing surface. The parser,
// solver, slot measurement, and guide hit rectangles run as shipped.
const ctx = { fillRect(){}, strokeRect(){}, fillText(){}, getImageData(){ return {data: new Uint8ClampedArray()}; } };
Object.assign(globalThis,{document:{createElement:()=>({getContext:()=>ctx})}});
const image = {width:1920,height:1080,data:new Uint8ClampedArray(1920*1080*4).fill(70)} as ImageData;
const cards:Box[] = [[1550,179,1694,323],[1709,179,1853,323],[1550,338,1694,482]];
for (const [l,t,r,b] of cards) for(let y=t;y<b;y++) image.data.fill(31,(y*image.width+l)*4,(y*image.width+r)*4);
const shapes:Box[] = cards.map(([l,t])=>[l+40,t+40,l+104,t+104]);
const slots = slotBounds(image,shapes);
slots.forEach((box,i)=>box.forEach((v,j)=>assert(Math.abs(v-cards[i][j])<=3)));

for (const size of [4,5,6]) {
  const bounds:Box = [32,48,32+size*37,48+size*37];
  const detections:CellDetection[]=[];
  for(let r=0;r<size;r++) for(let c=0;c<size;c++) {
    const x=bounds[0]+c*37, y=bounds[1]+r*37;
    detections.push({label:'cell_empty',box:[x+2,y+2,x+35,y+35],conf:.99});
  }
  const map=mapParser.parse(image,bounds,detections);
  assert.equal(map.num_row,size); assert.equal(map.num_col,size);
  const constraints=Array.from({length:size},(_,i)=>({GN:i>=size-2 ? 2 : 0}));
  const puzzle:PuzzleData={gridSize:{rows:size,cols:size},colors:['GN'],grid:map.map.map(row=>row.map(()=>({type:'empty'}))),
    pieces:[{id:'piece-0',color:'GN',shape:[[true,true],[true,true]]}],rowConstraints:constraints,colConstraints:constraints};
  const solution=solvePuzzle(puzzle)!;
  const {hits}=drawGuide(image,solution.solvedGrid,bounds,[slots[0]],['piece-0']);
  assert.equal(hits.length,5);
  assert.deepEqual(hits[0],[32+(size-2)*37,48+(size-2)*37,32+(size-1)*37,48+(size-1)*37,1]);
  assert.deepEqual(hits[3],[bounds[2]-37,bounds[3]-37,bounds[2],bounds[3],1]);
  assert.deepEqual(hits[4],[...slots[0],1]);
}
console.log('slot frames and 4x4 / 5x5 / 6x6 recognition, solver and guide coordinates OK');
