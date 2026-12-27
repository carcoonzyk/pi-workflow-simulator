/**
 * Offset to line/column conversion for source locations.
 *
 * Offsets handed in are UTF-16 code units (jsonc-parser's unit, research #41:
 * verified with astral characters). Lines and columns are 1-based, matching an
 * editor and the issue contract in delivery ticket #45.
 */
export interface LineColumn {
  readonly line: number;
  readonly column: number;
}

const NEWLINE = 10;

export function lineColumnAt(text: string, offset: number): LineColumn {
  const bounded = Math.max(0, Math.min(offset, text.length));
  let line = 1;
  let lastBreak = -1;
  for (let index = 0; index < bounded; index += 1) {
    if (text.charCodeAt(index) === NEWLINE) {
      line += 1;
      lastBreak = index;
    }
  }
  return { line, column: bounded - lastBreak };
}
