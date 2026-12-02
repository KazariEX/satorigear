import type { Root, TopLevelContent } from "mdast";
import { BlockKind } from "../constants/block.ts";
import { Character } from "../constants/character.ts";
import { buildBlockNode, createBuildContext } from "../fragment/block.ts";
import { shiftTail } from "../primitives.ts";
import { BlockLines, lineIndentOffset } from "./lines.ts";
import { type BlockTokenChange, BlockTokenStream } from "./tokens.ts";
import type { InlineProfile } from "../inline/profile.ts";
import type { SourceLocator, SourceSpan } from "../source-view.ts";
import type { BlockProfile } from "./profile.ts";

export interface BlockScanChange {
  newRecordEnd: number;
  offsetDelta: number;
  oldRecordEnd: number;
  oldRecordStart: number;
  stableBlockCount: number;
  tokenChange: BlockTokenChange;
}

export interface SourceChange {
  changedSpan: SourceSpan;
  nextSource: string;
  offsetDelta: number;
}

// Scanner-owned top-level records combine source and token geometry.
export interface BlockRecord extends SourceSpan {
  // Each block carries forward the furthest offset it or any earlier block may depend on,
  // so these ends never decrease and binary search can find the first block an edit may affect.
  dependencyEnd: number;
  tokenStart: number;
}

type RootSequence = (TopLevelContent | number)[];

export class BlockScanContext {
  #lineViews: BlockLines[] = [];
  #scanDepth = 0;
  #lookaheadEnd = 0;
  #profile: BlockProfile;
  #unwrappedLine = new BlockLines();
  startsInterruptingBlock: BlockProfile["interrupt"];

  constructor(profile: BlockProfile) {
    this.#profile = profile;
    this.startsInterruptingBlock = profile.interrupt;
  }

  endsWithParagraphLeaf(source: string, lines: BlockLines, index: number): boolean {
    let contentLines = lines;
    let contentIndex = index;
    while (true) {
      const contentOffset = lineIndentOffset(source, contentLines, contentIndex);
      if (contentOffset < 0) {
        return false;
      }
      const unwrap = this.#profile.unwraps[source.charCodeAt(contentOffset)];
      if (unwrap?.(source, contentLines, contentIndex, contentOffset, this.#unwrappedLine)) {
        contentLines = this.#unwrappedLine;
        contentIndex = 0;
        continue;
      }
      return !this.startsInterruptingBlock(source, contentLines, contentIndex, contentOffset);
    }
  }

  retainLookahead(end: number): void {
    this.#lookaheadEnd = Math.max(this.#lookaheadEnd, end);
  }

  /** Borrows the projected view for children of the active scan. */
  createLineView(
    lines: BlockLines,
    index: number,
    start: number,
    prefixColumns: number,
  ): BlockLines {
    const depth = this.#scanDepth - 1;
    const view = this.#lineViews[depth] ??= new BlockLines();
    view.resetFrom(lines, index, start, prefixColumns);
    return view;
  }

  /** Scans direct blocks in a line view and visits their line and token ranges. */
  scanBlockLines(
    source: string,
    lines: BlockLines,
    tokens: BlockTokenStream,
    visit?: (lineStart: number, lineEnd: number, tokenStart: number) => void,
    stopsBefore?: (start: number) => boolean,
    sequence?: RootSequence,
  ): void {
    const { starts, fallback } = this.#profile;
    const physicallyContiguous = lines.physicallyContiguous();
    this.#scanDepth++;
    try {
      for (let index = 0; index < lines.length;) {
        let start = lines.start(index);
        let lineEnd = lines.end(index);
        while (start === lineEnd) {
          if (++index === lines.length) {
            return;
          }
          start = lines.start(index);
          lineEnd = lines.end(index);
        }
        // Scan leading whitespace once to distinguish blank lines from block indent.
        let contentOffset = start;
        let columns = physicallyContiguous ? 0 : lines.prefixColumns(index);
        let code = Character.VirtualBlockIndent;
        while (contentOffset < lineEnd) {
          code = source.charCodeAt(contentOffset);
          if (code !== Character.Space && code !== Character.CharacterTabulation) {
            break;
          }
          columns += code === Character.Space ? 1 : 4 - columns % 4;
          contentOffset++;
        }
        if (contentOffset === lineEnd) {
          index++;
          continue;
        }
        if (stopsBefore?.(start)) {
          return;
        }
        if (columns > 3) {
          contentOffset = -1;
          code = Character.VirtualBlockIndent;
        }
        const lineStart = index;
        const tokenStart = tokens.length;
        const result = (
          starts[code + 1]?.(source, lines, tokens, index, contentOffset, this) ??
          fallback?.(source, lines, tokens, index, contentOffset, this)
        );
        if (result === void 0) {
          throw new Error("No block fallback");
        }
        if (typeof result === "number") {
          index = result;
          sequence?.push(lineStart);
        }
        else {
          index = result.nextLine;
          if (sequence) {
            const last = index - 1;
            const afterEnding = result.end > lines.end(last) && result.end === lines.next(last);
            result.node.position = {
              start: {
                line: lineStart + 1,
                column: result.start - start + 1,
                offset: result.start,
              },
              end: {
                line: last + (afterEnding ? 2 : 1),
                column: afterEnding ? 1 : result.end - lines.start(last) + 1,
                offset: result.end,
              },
            };
            if (result.definitionKey !== void 0) {
              tokens.addDefinition(result.definitionKey);
            }
            sequence.push(result.node);
          }
          else {
            tokens.push(BlockKind.DirectNode, result.start, result.end, result);
          }
        }
        visit?.(lineStart, index, tokenStart);
      }
    }
    finally {
      this.#scanDepth--;
    }
  }

  scanRecords(
    source: string,
    lines: BlockLines,
    tokens: BlockTokenStream,
    tokenOffset = 0,
    stopsBefore?: (start: number) => boolean,
  ): BlockRecord[] {
    const records: BlockRecord[] = [];
    this.#lookaheadEnd = 0;
    this.scanBlockLines(source, lines, tokens, (lineStart, lineEnd, tokenStart) => {
      const end = lines.next(lineEnd - 1);
      records.push({
        start: lines.start(lineStart),
        end,
        dependencyEnd: Math.max(end, this.#lookaheadEnd),
        tokenStart: tokenOffset + tokenStart,
      });
    }, stopsBefore);
    return records;
  }
}

// Projection and inline resolution borrow only the scanner's indexed semantic view.
export type BlockStructure = Pick<BlockScanner, "builds" | "records" | "tokens">;

export class BlockScanner {
  // Document edits borrow and return a shared token buffer.
  static #replacement?: BlockTokenStream;

  #context: BlockScanContext;
  #lines = new BlockLines();
  #records: BlockRecord[] = [];
  readonly tokens = new BlockTokenStream();
  readonly builds: BlockProfile["builds"];

  constructor(profile: BlockProfile) {
    this.#context = new BlockScanContext(profile);
    this.builds = profile.builds;
  }

  parse(source: string, profile: InlineProfile): Root {
    const lines = this.#lines;
    lines.scan(source);
    try {
      const children: RootSequence = [];
      this.#context.scanBlockLines(source, lines, this.tokens, void 0, void 0, children);
      const locator = lines.locator();
      const context = createBuildContext(source, this, profile, locator);

      let token = 0;
      for (let index = 0; index < children.length; index++) {
        const entry = children[index];
        if (typeof entry === "number") {
          lines.advanceToLine(entry);
          children[index] = buildBlockNode(token, context);
          token += this.tokens.nodeLength(token);
        }
      }

      return {
        type: "root",
        children: children as TopLevelContent[],
        position: {
          start: {
            line: 1,
            column: 1,
            offset: 0,
          },
          end: locator.locationEnd(),
        },
      };
    }
    finally {
      // Token metadata can retain source slices while the parser is idle.
      this.tokens.reset();
    }
  }

  scan(source: string): void {
    this.#lines.scan(source);
    this.tokens.reset();
    this.#records = this.#context.scanRecords(source, this.#lines, this.tokens);
  }

  get records(): readonly BlockRecord[] {
    return this.#records;
  }

  locator(startLine?: number): SourceLocator {
    return this.#lines.locator(startLine);
  }

  edit(change: SourceChange): BlockScanChange {
    const { changedSpan, nextSource, offsetDelta } = change;
    const context = this.#context;
    const lines = this.#lines;
    // Map the new damage end back to the old source with the total edit delta.
    const oldChangedEnd = changedSpan.end - offsetDelta;

    // 1. Locate a conservative block restart and update the physical lines around the edit.
    const records = this.#records;
    const affectedIndex = findAffectedRecord(records, changedSpan.start);
    const affectedRecord = records[affectedIndex];
    const restartIndex = (
      // Only the leading gap has no preceding record to provide the usual one-record lookbehind.
      affectedIndex === 0 && affectedRecord?.start > changedSpan.start
        ? -1
        : affectedRecord && affectedRecord.end < changedSpan.start
          ? affectedIndex
          : Math.max(0, affectedIndex - 1)
    );
    const restartRecord = records[restartIndex];
    const restartOffset = restartRecord?.start ?? 0;
    lines.edit(nextSource, changedSpan.start, oldChangedEnd, offsetDelta);
    const scanLineStart = lines.indexAtOrAfter(restartOffset);
    const stableBlockCount = Math.max(0, restartIndex);
    const oldTokenStart = restartRecord?.tokenStart ?? 0;

    // 2. Rescan from that boundary until the unchanged suffix starts at a shared root block boundary.
    const replacement = BlockScanner.#replacement ?? new BlockTokenStream();
    BlockScanner.#replacement = void 0;
    const scanLines = scanLineStart === 0 ? lines : lines.view(scanLineStart);
    let oldRecordEnd = records.length;
    let candidate = affectedIndex;
    const rescannedRecords = context.scanRecords(nextSource, scanLines, replacement, oldTokenStart, (start) => {
      if (start < changedSpan.end) {
        return false;
      }
      const oldStart = start - offsetDelta;
      // Moving a block across offset zero can change frontmatter recognition.
      if (offsetDelta && (start === 0 || oldStart === 0) && this.builds[BlockKind.Frontmatter]) {
        return false;
      }
      while (candidate < records.length && records[candidate].start < oldStart) {
        candidate++;
      }
      if (records[candidate]?.start !== oldStart) {
        return false;
      }
      oldRecordEnd = candidate;
      return true;
    });

    // 3. Replace the rescanned token window, then map the narrowed token damage to record ranges.
    const oldTokenLength = this.tokens.length;
    const oldTokenEnd = records[oldRecordEnd]?.tokenStart ?? oldTokenLength;
    const tokenChange = this.tokens.replace(
      oldTokenStart,
      oldTokenEnd,
      replacement,
      changedSpan.start,
      oldChangedEnd,
      offsetDelta,
    );
    replacement.reset();
    BlockScanner.#replacement = replacement;
    const tokenDelta = tokenChange.newEnd - tokenChange.oldEnd;
    // Record ranges are contiguous, and their starts remain in old coordinates until suffix shifting below.
    let oldRecordStart = stableBlockCount;
    while (
      oldRecordStart < records.length &&
      (records[oldRecordStart + 1]?.tokenStart ?? oldTokenLength) <= tokenChange.oldStart
    ) {
      oldRecordStart++;
    }
    const newRecordEnd = stableBlockCount + rescannedRecords.length;
    shiftTail(records, oldRecordEnd, newRecordEnd);
    for (let index = 0; index < rescannedRecords.length; index++) {
      records[stableBlockCount + index] = rescannedRecords[index];
    }
    if (offsetDelta !== 0 || tokenDelta !== 0) {
      for (let index = newRecordEnd; index < records.length; index++) {
        const record = records[index];
        record.start += offsetDelta;
        record.end += offsetDelta;
        record.dependencyEnd += offsetDelta;
        record.tokenStart += tokenDelta;
      }
    }
    joinRecordDependencies(records, stableBlockCount, newRecordEnd);
    joinRecordDependencies(records, newRecordEnd, records.length);

    return {
      newRecordEnd,
      offsetDelta,
      oldRecordEnd,
      oldRecordStart,
      stableBlockCount,
      tokenChange,
    };
  }
}

function findAffectedRecord(records: readonly BlockRecord[], offset: number): number {
  let low = 0;
  let high = records.length - 1;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (records[middle].dependencyEnd < offset) {
      low = middle + 1;
    }
    else {
      high = middle;
    }
  }
  return low;
}

// Each range already has monotonic dependency ends. Only its leading records can need raising.
function joinRecordDependencies(records: BlockRecord[], start: number, end: number): void {
  if (start > 0) {
    const dependencyEnd = records[start - 1].dependencyEnd;
    for (let index = start; index < end && records[index].dependencyEnd < dependencyEnd; index++) {
      records[index].dependencyEnd = dependencyEnd;
    }
  }
}
