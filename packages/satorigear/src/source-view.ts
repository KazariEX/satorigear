import { ScratchView } from "./block/scratch.ts";
import { BlockKind, boundaryBreak } from "./constants/block.ts";
import type { BlockTokenStream } from "./block/tokens.ts";
import type { InlineTokenizer } from "./inline/tokenizer.ts";
import type { InlineTokenStream } from "./inline/tokens.ts";

export interface SourceLocation {
  line: number;
  column: number;
  offset: number;
}

export interface SourcePosition {
  end: SourceLocation;
  start: SourceLocation;
}

export interface SourceSpan {
  end: number;
  start: number;
}

export interface SourceLocator {
  normalizeLineEndings: (value: string) => string;
  locationAt: (offset: number) => SourceLocation;
  positionAt: (start: number, end: number) => SourcePosition;
  locationEnd: () => SourceLocation;
}

export function cloneLocation(location: SourceLocation): SourceLocation {
  return {
    line: location.line,
    column: location.column,
    offset: location.offset,
  };
}

function containingSegment(mappings: number[], offset: number): number {
  let low = 0;
  let high = (mappings.length >>> 1) - 1;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (offset < mappings[middle * 2 + 1]) {
      high = middle;
    }
    else {
      low = middle + 1;
    }
  }
  return low * 2;
}

export class SourceView {
  #mappings: number | number[] = 0;
  #withBoundaryBreak = false;
  text = "";

  reset(source: string, tokens: BlockTokenStream, tokenStart: number, nodeLength: number): void {
    this.#withBoundaryBreak = tokens.value(tokenStart) === boundaryBreak;
    const first = tokenStart + 1;
    let count = nodeLength - 1;
    // An inline frame can end with an empty chunk recorded as None.
    if (count > 1 && tokens.kind(first + count - 1) === BlockKind.None) {
      count--;
    }
    if (count === 1) {
      const start = tokens.start(first);
      this.#mappings = start;
      this.text = source.slice(start, tokens.end(first));
      return;
    }
    const parts = new Array<string>(count);
    const mappings = new Array<number>(count * 2);
    for (let index = 0, viewEnd = 0; index < count; index++) {
      const start = tokens.start(first + index);
      const end = tokens.end(first + index);
      parts[index] = source.slice(start, end);
      mappings[index * 2] = start - viewEnd;
      mappings[index * 2 + 1] = viewEnd += end - start;
    }
    this.#mappings = mappings;
    this.text = parts.join("");
  }

  tokenize(tokenize: InlineTokenizer, scratch = false): InlineTokenStream {
    return tokenize(
      this.text,
      this.#withBoundaryBreak,
      this.#withBoundaryBreak || !(scratch && ScratchView.supports)
        ? void 0
        : this.#mappings,
    );
  }

  /** Maps an offset at an internal gap to the following source mapping. */
  mapOffset(offset: number): number {
    const mappings = this.#mappings;
    if (typeof mappings === "number") {
      return mappings + offset;
    }
    const index = containingSegment(mappings, offset);
    return mappings[index] + offset;
  }

  /** Maps an exclusive end at an internal gap to the preceding source mapping. */
  mapEnd(offset: number): number {
    const mappings = this.#mappings;
    if (typeof mappings === "number") {
      return mappings + offset;
    }
    const index = containingSegment(mappings, Math.max(0, offset - 1));
    return mappings[index] + offset;
  }

  shift(delta: number): void {
    const mappings = this.#mappings;
    if (typeof mappings === "number") {
      this.#mappings = mappings + delta;
      return;
    }
    for (let index = 0; index < mappings.length; index += 2) {
      mappings[index] += delta;
    }
  }
}
