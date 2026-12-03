import { Character } from "../constants/character.ts";
import { ScratchView } from "./scratch.ts";
import type { SourceLocation, SourceLocator, SourcePosition } from "../source-view.ts";

const enum BlockLineField {
  Start,
  End,
  Next,
  State,
  Stride,
}

const enum BlockLineState {
  Lazy = 1,
}

const enum BlockLineCapacity {
  Initial = 4,
  LocatorTail = 2,
  DoublingLimit = 16,
}

export const enum IndentedLine {
  Appended = -3,
  Blank,
  Indented,
}

interface ScanningResult {
  fields: Int32Array;
  length: number;
  normalized: boolean;
}

// Typical Markdown lines exceed 16 characters; cap the hint at 16,384 lines.
function getLineCapacity(sourceLength: number): number {
  return Math.min((sourceLength + 15) >>> 4, 16384);
}

function growLineFields(fields: Int32Array, fieldLength: number): Int32Array {
  if (fieldLength <= fields.length) {
    return fields;
  }
  let capacity = fields.length / BlockLineField.Stride;
  while (capacity < fieldLength / BlockLineField.Stride) {
    capacity += capacity < BlockLineCapacity.DoublingLimit
      ? Math.max(BlockLineCapacity.Initial, capacity)
      : capacity >>> 1;
  }
  const next = new Int32Array(capacity * BlockLineField.Stride);
  next.set(fields);
  return next;
}

class Latin1 {
  static scan(source: string, fields: Int32Array): ScanningResult {
    const limit = source.length;
    const wordLimit = ScratchView.prepare(limit);
    const bytes = ScratchView.bytes;
    const words = ScratchView.words;
    bytes.write(source, 0, limit, "latin1");
    let field = 0;
    let start = 0;
    let cursor = 0;
    let crnext = -1;
    while (cursor < wordLimit) {
      // Worst case: <= 1 row per real byte; padding emits nothing.
      // Reserving per segment keeps the inner loop free of growth checks.
      fields = growLineFields(fields, field + Math.min(32, limit - cursor) * BlockLineField.Stride);
      const available = (fields.length - field) / BlockLineField.Stride;
      const wordEnd = cursor > limit - available ? wordLimit : cursor + (available & ~31);
      for (; ;) {
        const offset = cursor >>> 2;
        const word0 = words[offset];
        const word1 = words[offset | 1];
        const word2 = words[offset | 2];
        const word3 = words[offset | 3];
        const word4 = words[offset | 4];
        const word5 = words[offset | 5];
        const word6 = words[offset | 6];
        const word7 = words[offset | 7];

        // Find potential line endings four bytes at a time.
        const hits0 = word0 - 0x10101010 & ~word0 & 0x80808080;
        const hits1 = word1 - 0x10101010 & ~word1 & 0x80808080;
        const hits2 = word2 - 0x10101010 & ~word2 & 0x80808080;
        const hits3 = word3 - 0x10101010 & ~word3 & 0x80808080;
        const hits4 = word4 - 0x10101010 & ~word4 & 0x80808080;
        const hits5 = word5 - 0x10101010 & ~word5 & 0x80808080;
        const hits6 = word6 - 0x10101010 & ~word6 & 0x80808080;
        const hits7 = word7 - 0x10101010 & ~word7 & 0x80808080;

        if (hits0 | hits1 | hits2 | hits3 | hits4 | hits5 | hits6 | hits7) {
          // 1. hits0 >>> 4 | hits1      => [3][7][11][15][19][23][27][31]
          // 2. Math.imul(~, Mag) >>> 24 => [0][4][ 1][ 5][ 2][ 6][ 3][ 7]
          let events = Math.imul(hits0 >>> 4 | hits1, 0x00204081) >>> 24
          /* .... */ | Math.imul(hits2 >>> 4 | hits3, 0x00204081) >>> 24 << 8
          /* .... */ | Math.imul(hits4 >>> 4 | hits5, 0x00204081) >>> 24 << 16
          /* .... */ | Math.imul(hits6 >>> 4 | hits7, 0x00204081) >>> 24 << 24;
          const last = cursor + 31;
          do {
            // Latin1 copying retains low bytes, so exclude non-Latin1 aliases:
            // "上"(0x4E0A), "不"(0x4E0D), "č"(0x010D), ...
            const at = last - Math.clz32(events & -events);
            const code = source.charCodeAt(at);
            let next = at + 1;
            if (code !== Character.LineFeed) {
              if (code !== Character.CarriageReturn) {
                continue;
              }
              crnext = next;
              // Consume an adjacent LF in this block; cross-block LF uses the carry below.
              if (events >>> (at & 31) & 2 && source.charCodeAt(next) === Character.LineFeed) {
                next++;
                events &= events - 1;
              }
            }
            else if (at === crnext) {
              // Absorb the cross-block LF into the previous row's next.
              fields[field - BlockLineField.Stride | BlockLineField.Next] = next;
              start = next;
              continue;
            }
            fields[field | BlockLineField.Start] = start;
            fields[field | BlockLineField.End] = at;
            fields[field | BlockLineField.Next] = next;
            field += BlockLineField.Stride;
            start = next;
          }
          while (events &= events - 1);
        }
        cursor += 32;
        if (cursor >= wordEnd) {
          break;
        }
      }
    }

    if (start < limit) {
      fields = growLineFields(fields, field + BlockLineField.Stride);
      fields[field | BlockLineField.Start] = start;
      fields[field | BlockLineField.End] = limit;
      fields[field | BlockLineField.Next] = limit;
      field += BlockLineField.Stride;
    }

    return {
      fields,
      length: field / BlockLineField.Stride,
      normalized: crnext < 0,
    };
  }
}

class Index0 {
  static scan(source: string, fields: Int32Array, sourceOffset: number, start = sourceOffset): ScanningResult {
    let field = 0;
    let lf = source.indexOf("\n");
    let cr = source.indexOf("\r");
    const normalized = cr < 0;
    const limit = source.length;
    const sourceEnd = sourceOffset + limit;

    while (start < sourceEnd) {
      let end = lf;
      let next = end + 1;
      if (cr !== -1 && (end < 0 || cr < end)) {
        end = cr;
        next = end + (source.charCodeAt(end + 1) === Character.LineFeed ? 2 : 1);
        cr = source.indexOf("\r", next);
        if (lf !== -1 && lf < next) {
          lf = source.indexOf("\n", next);
        }
      }
      else if (lf < 0) {
        end = next = limit;
      }
      else {
        lf = source.indexOf("\n", next);
      }
      if (field >= fields.length) {
        const capacity = Math.max(field / BlockLineField.Stride + 1, getLineCapacity(limit));
        fields = growLineFields(fields, capacity * BlockLineField.Stride);
      }
      fields[field | BlockLineField.Start] = start;
      fields[field | BlockLineField.End] = sourceOffset + end;
      fields[field | BlockLineField.Next] = sourceOffset + next;
      field += BlockLineField.Stride;
      start = sourceOffset + next;
    }

    return {
      fields,
      length: field / BlockLineField.Stride,
      normalized,
    };
  }
}

export class BlockLines implements SourceLocator {
  #child?: BlockLines;
  #fields: Int32Array;
  #length = 0;
  #locatorLine = 1;
  #locatorNext = 0;
  #locatorStart = 0;
  #normalized = true;
  #sourceLength: number;

  constructor(
    sourceLength = 0,
    fields: Int32Array = new Int32Array(BlockLineCapacity.Initial * BlockLineField.Stride),
  ) {
    this.#sourceLength = sourceLength;
    this.#fields = fields;
  }

  /** Rebuilds the physical line index while retaining its backing store. */
  scan(source: string): void {
    this.#sourceLength = source.length;
    const fields = growLineFields(this.#fields, getLineCapacity(source.length) * BlockLineField.Stride);
    const result = ScratchView.supports
      ? Latin1.scan(source, fields)
      : Index0.scan(source, fields, 0);
    this.#fields = result.fields;
    this.#length = result.length;
    this.#normalized = result.normalized;
  }

  get length(): number {
    return this.#length;
  }

  start(index: number): number {
    return this.#fields[index * BlockLineField.Stride | BlockLineField.Start];
  }

  end(index: number): number {
    return this.#fields[index * BlockLineField.Stride | BlockLineField.End];
  }

  next(index: number): number {
    return this.#fields[index * BlockLineField.Stride | BlockLineField.Next];
  }

  prefixColumns(index: number): number {
    return this.#fields[index * BlockLineField.Stride | BlockLineField.State] >>> 1;
  }

  lazy(index: number): boolean {
    return (this.#fields[index * BlockLineField.Stride | BlockLineField.State] & BlockLineState.Lazy) !== 0;
  }

  indexAtOrAfter(offset: number): number {
    let low = 0;
    let high = this.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (this.start(middle) < offset) {
        low = middle + 1;
      }
      else {
        high = middle;
      }
    }
    return low;
  }

  /** Resets and returns the line-owned locator for monotonically increasing source offsets. */
  locator(startLine?: number): SourceLocator {
    let field = this.#length * BlockLineField.Stride;
    const emptyLast = (
      field === 0 ||
      this.#fields[field - BlockLineField.Stride | BlockLineField.End] < this.#sourceLength
    );
    const fields = this.#fields = growLineFields(
      this.#fields,
      field + (emptyLast ? BlockLineCapacity.LocatorTail : 1) * BlockLineField.Stride,
    );
    // These boundaries belong to the locator and do not add scanned rows.
    if (emptyLast) {
      fields[field | BlockLineField.Start] = this.#sourceLength;
      field += BlockLineField.Stride;
    }
    fields[field | BlockLineField.Start] = this.#sourceLength + 1;
    this.advanceToLine(startLine ?? 0);
    return this;
  }

  /** Starts the next position lookup at a known physical row. */
  advanceToLine(index: number): void {
    const field = index * BlockLineField.Stride;
    this.#locatorLine = index + 1;
    this.#locatorStart = this.#fields[field | BlockLineField.Start];
    this.#locatorNext = this.#fields[field + BlockLineField.Stride | BlockLineField.Start];
  }

  /** Normalizes a fragment only when retained source may contain carriage returns. */
  normalizeLineEndings(value: string): string {
    return this.#normalized || !value.includes("\r")
      ? value
      : value.replace(/\r\n|\r/g, "\n");
  }

  /**
   * Locates an offset in the source after {@link locator} resets the cursor.
   * Each successor's start is the exclusive boundary of the current line.
   */
  locationAt(offset: number): SourceLocation {
    let line = this.#locatorLine;
    let start = this.#locatorStart;
    let next = this.#locatorNext;
    if (next <= offset) {
      const fields = this.#fields;
      do {
        line++;
        start = next;
        next = fields[line * BlockLineField.Stride | BlockLineField.Start];
      }
      while (next <= offset);
      this.#locatorLine = line;
      this.#locatorStart = start;
      this.#locatorNext = next;
    }
    return {
      line,
      column: offset - start + 1,
      offset,
    };
  }

  /** Locates both boundaries when no nested location must occur between them. */
  positionAt(start: number, end: number): SourcePosition {
    return {
      start: this.locationAt(start),
      end: this.locationAt(end),
    };
  }

  /** Reads the document end without moving the ordered position cursor. */
  locationEnd(): SourceLocation {
    const offset = this.#sourceLength;
    const index = this.start(this.#length) === offset ? this.#length : this.#length - 1;
    return {
      line: index + 1,
      column: offset - this.start(index) + 1,
      offset,
    };
  }

  /** Whether this view retains physically adjacent source lines. */
  physicallyContiguous(): boolean {
    return this.#sourceLength > 0;
  }

  /** Reads a range of logical lines with normalized line endings. */
  text(source: string, start: number, end: number, includesEnding = false): string {
    if (start >= end) {
      return "";
    }
    const last = end - 1;
    if (this.physicallyContiguous()) {
      return this.normalizeLineEndings(
        source.slice(this.start(start), includesEnding ? this.next(last) : this.end(last)),
      );
    }
    const count = end - start;
    const trailing = includesEnding && this.end(last) < this.next(last);
    const parts = new Array<string>(trailing ? count + 1 : count);
    for (let line = start; line < end; line++) {
      parts[line - start] = " ".repeat(this.prefixColumns(line)) + source.slice(this.start(line), this.end(line));
    }
    if (trailing) {
      parts[count] = "";
    }
    return parts.join("\n");
  }

  push(
    start: number,
    end: number,
    next: number,
    prefixColumns: number,
    lazy: boolean,
  ): void {
    const field = this.#length * BlockLineField.Stride;
    let fields = this.#fields;
    if (field >= fields.length) {
      this.#fields = growLineFields(this.#fields, field + BlockLineField.Stride);
      fields = this.#fields;
    }
    const state = prefixColumns * 2 + (lazy ? BlockLineState.Lazy : 0);
    fields[field | BlockLineField.Start] = start;
    fields[field | BlockLineField.End] = end;
    fields[field | BlockLineField.Next] = next;
    fields[field | BlockLineField.State] = state;
    this.#length++;
  }

  pushFrom(
    lines: BlockLines,
    index: number,
    start = lines.start(index),
    prefixColumns = lines.prefixColumns(index),
    lazy = false,
  ): void {
    this.push(start, lines.end(index), lines.next(index), prefixColumns, lazy);
  }

  /** Appends an indented line, or reports its block start offset when underindented. */
  pushAfterColumns(source: string, lines: BlockLines, index: number, columns: number): number {
    let offset = lines.start(index);
    let consumed = lines.prefixColumns(index);
    const end = lines.end(index);
    while (offset < end && consumed < columns) {
      const code = source.charCodeAt(offset);
      if (code === Character.Space) {
        consumed++;
      }
      else if (code === Character.CharacterTabulation) {
        consumed += tabWidthAt(source, offset);
      }
      else {
        break;
      }
      offset++;
    }
    if (offset === end) {
      return IndentedLine.Blank;
    }
    if (consumed < columns) {
      return consumed <= 3 ? offset : IndentedLine.Indented;
    }
    if (trimLineWhitespaceStart(source, offset, end) < end) {
      this.push(offset, end, lines.next(index), consumed - columns, false);
      return IndentedLine.Appended;
    }
    return IndentedLine.Blank;
  }

  pop(): void {
    if (this.#length > 0) {
      this.#length--;
    }
  }

  /** Resets the nested child view. Consume it before scanning a sibling. */
  child(index: number, start: number, prefixColumns: number): BlockLines {
    const child = this.#child ??= new BlockLines();
    child.#length = 0;
    child.pushFrom(this, index, start, prefixColumns);
    return child;
  }

  /** Component bodies scan this borrowed range to completion before the owner resumes. */
  view(start: number, end: number): BlockLines {
    const result = new BlockLines(
      this.#sourceLength,
      this.#fields.subarray(start * BlockLineField.Stride, end * BlockLineField.Stride),
    );
    // A range stays at the same nesting depth. Its child can overwrite the owner's idle child.
    result.#child = this.#child;
    result.#length = end - start;
    result.#normalized = this.#normalized;
    return result;
  }

  edit(
    nextSource: string,
    damageStart: number,
    oldDamageEnd: number,
    delta: number,
  ): void {
    // The first line starting strictly after the old edit end has an unchanged left boundary.
    const suffix = this.indexAtOrAfter(oldDamageEnd + 1);
    const oldSuffixOffset = suffix < this.length ? this.start(suffix) : nextSource.length - delta;
    const newSuffixOffset = oldSuffixOffset + delta;
    // Include the preceding line at an exact boundary so CR and LF can join across the edit.
    const prefixEnd = Math.max(0, this.indexAtOrAfter(damageStart) - 1);
    const restartOffset = prefixEnd === 0 ? 0 : this.start(prefixEnd);
    // The existing row identifies a newline-free prefix. Include its old ending
    // when the edit starts at a line boundary, so CRLF can still split or join.
    const scanStart = Math.min(damageStart, this.end(prefixEnd));
    const changedSource = nextSource.slice(scanStart, newSuffixOffset);
    // Reuse the discarded rows. At EOF the scanner can also consume spare capacity.
    // Index0 grows into independent storage before it would overwrite a retained row.
    const firstField = prefixEnd * BlockLineField.Stride;
    const suffixField = suffix < this.#length ? suffix * BlockLineField.Stride : void 0;
    const available = this.#fields.subarray(firstField, suffixField);
    const changed = Index0.scan(changedSource, available, scanStart, restartOffset);
    const nextSuffix = prefixEnd + changed.length;
    const length = nextSuffix + this.#length - suffix;
    const fields = this.#fields = growLineFields(this.#fields, length * BlockLineField.Stride);
    if (nextSuffix !== suffix) {
      fields.copyWithin(
        nextSuffix * BlockLineField.Stride,
        suffix * BlockLineField.Stride,
        this.#length * BlockLineField.Stride,
      );
    }
    if (changed.fields !== available) {
      fields.set(changed.fields.subarray(0, changed.length * BlockLineField.Stride), firstField);
    }
    this.#length = length;
    this.#sourceLength = nextSource.length;
    this.#normalized &&= changed.normalized;
    if (delta !== 0) {
      this.#shiftPositions(nextSuffix, delta);
    }
  }

  #shiftPositions(start: number, delta: number): void {
    const fields = this.#fields;
    const fieldLength = this.#length * BlockLineField.Stride;
    for (let field = start * BlockLineField.Stride; field < fieldLength; field += BlockLineField.Stride) {
      fields[field | BlockLineField.Start] += delta;
      fields[field | BlockLineField.End] += delta;
      fields[field | BlockLineField.Next] += delta;
    }
  }
}

/** Slices a line after consuming up to the requested indent columns. */
export function dedentLine(source: string, lines: BlockLines, index: number, indent: number, end: number): string {
  const lineEnd = lines.end(index);
  let offset = lines.start(index);
  let columns = lines.prefixColumns(index);
  while (offset < lineEnd && columns < indent) {
    const code = source.charCodeAt(offset);
    if (code === Character.Space) {
      columns++;
    }
    else if (code === Character.CharacterTabulation) {
      columns += tabWidthAt(source, offset);
    }
    else {
      break;
    }
    offset++;
  }
  return columns > indent
    ? " ".repeat(columns - indent) + source.slice(offset, end)
    : source.slice(offset, end);
}

/** Returns the first content offset after consuming up to three indent columns. */
export function lineIndentOffset(source: string, lines: BlockLines, index: number): number {
  const end = lines.end(index);
  let offset = lines.start(index);
  let columns = lines.prefixColumns(index);
  while (offset < end && columns <= 3) {
    const code = source.charCodeAt(offset);
    if (code === Character.Space) {
      columns++;
      offset++;
    }
    else if (code === Character.CharacterTabulation) {
      columns += tabWidthAt(source, offset);
      offset++;
    }
    else {
      return offset;
    }
  }
  return -1;
}

/** Returns the column indent of a content offset within a line view. */
export function lineIndentColumns(source: string, lines: BlockLines, index: number, contentOffset: number): number {
  if (lines.physicallyContiguous()) {
    return contentOffset - lines.start(index);
  }
  let columns = lines.prefixColumns(index);
  for (let offset = lines.start(index); offset < contentOffset; offset++) {
    columns += source.charCodeAt(offset) === Character.Space ? 1 : tabWidthAt(source, offset);
  }
  return columns;
}

export function isBlankLine(source: string, lines: BlockLines, index: number): boolean {
  const end = lines.end(index);
  return trimLineWhitespaceStart(source, lines.start(index), end) === end;
}

export function trimLineWhitespaceStart(source: string, start: number, end: number): number {
  while (start < end) {
    const code = source.charCodeAt(start);
    if (code !== Character.Space && code !== Character.CharacterTabulation) {
      break;
    }
    start++;
  }
  return start;
}

export function trimLineWhitespaceEnd(source: string, start: number, end: number): number {
  while (end > start) {
    const code = source.charCodeAt(end - 1);
    if (code !== Character.Space && code !== Character.CharacterTabulation) {
      break;
    }
    end--;
  }
  return end;
}

export function tabWidthAt(source: string, offset: number): number {
  let start = offset;
  while (start > 0) {
    const code = source.charCodeAt(start - 1);
    if (
      code === Character.CharacterTabulation ||
      code === Character.LineFeed ||
      code === Character.CarriageReturn
    ) {
      break;
    }
    start--;
  }
  return 4 - (offset - start & 3);
}
