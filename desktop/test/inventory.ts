import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { pieceParser } from '../../frontend/src/core/pieceParser';

class Pixels {
  constructor(public data: Uint8ClampedArray, public width: number, public height: number) {}
}
Object.assign(globalThis,{ImageData: Pixels});

async function main() {
  const [before,after]=process.argv.slice(2);
  const { Jimp }=createRequire(new URL('../../frontend/package.json',import.meta.url))('jimp');
  for (const [file,expected] of [[before,[6,3,4]],[after,[6,3]]] as const) {
    const {bitmap}=await Jimp.read(file);
    const image=new Pixels(new Uint8ClampedArray(bitmap.data),bitmap.width,bitmap.height) as ImageData;
    const pieces=pieceParser.parseInventory(image,[1534,144,1864,970]);
    assert.deepEqual(pieces.map(p=>p.coords.length),expected);
    assert.deepEqual(pieces[1].coords,[[0,0],[1,0],[2,0]]);
    console.log(pieces.map(p=>p.coords.length));
  }
}
main().catch(err=>{ console.error(err);process.exitCode=1; });
