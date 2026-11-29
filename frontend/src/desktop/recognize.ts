import { getImageProcessor, metadataToPuzzleData } from '../core/imageProcessor';
import { solvePuzzle } from '../core/solver';
import { drawGuide, slotBounds, type HitRect } from './guide';

interface Frame { width: number; height: number; rgba: Uint8Array }
declare global {
  interface Window {
    inference: {
      listen(callback: (frame: Frame) => void): void;
      finish(result: { rgba: Uint8ClampedArray; hits: HitRect[] } | { error: string }): void;
    };
  }
}

async function recognize(frame: Frame) {
  const image = new ImageData(new Uint8ClampedArray(frame.rgba), frame.width, frame.height);
  const processor = await getImageProcessor();
  const { metadata, gridBox, pieceBoxes, constraintsComplete } = await processor.processLocated(image);
  if (!gridBox || !constraintsComplete || !metadata.num_row || !metadata.num_col || !pieceBoxes.length) {
    return { error: '퍼즐을 읽지 못했습니다. 격자, 행·열 조건과 오른쪽 부품이 모두 보이는지 확인하세요.' };
  }
  const puzzle = metadataToPuzzleData(metadata);
  // Include every observed color when checking constraints, including fixed cells.
  puzzle.colors = [...new Set([...puzzle.colors, ...puzzle.pieces.map(p => p.color),
    ...metadata.row_constraints.map(c => c.color), ...metadata.col_constraints.map(c => c.color),
    ...metadata.map.flat().filter(c => c !== 'EP' && c !== 'BK')])];
  for (const color of puzzle.colors) {
    const rows = puzzle.rowConstraints.map(c => c[color] ?? 0);
    const cols = puzzle.colConstraints.map(c => c[color] ?? 0);
    if (rows.some(n => n > metadata.num_col) || cols.some(n => n > metadata.num_row)
      || rows.reduce((a,b) => a+b,0) !== cols.reduce((a,b) => a+b,0)) {
      return { error: '읽은 행·열 조건이 서로 맞지 않습니다. 표시 모드를 바꾸고 다시 시도하세요.' };
    }
  }
  const solution = solvePuzzle(puzzle);
  if (!solution) return { error: '인식한 부품과 행·열 조건으로 가능한 배치가 없습니다.' };
  return drawGuide(image, solution.solvedGrid, gridBox, slotBounds(image,pieceBoxes), puzzle.pieces.map(p => p.id));
}

window.inference.listen(async frame => {
  try { window.inference.finish(await recognize(frame)); }
  catch (e) { window.inference.finish({ error: '화면 인식 오류 · ' + (e instanceof Error ? e.message : String(e)) }); }
});
