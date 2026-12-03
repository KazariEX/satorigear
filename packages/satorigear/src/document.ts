import type { Root, TopLevelContent } from "mdast";
import { type BlockRecord, type BlockScanChange, BlockScanner, type SourceChange } from "./block/scanner.ts";
import { type BlockBuildContext, buildBlockNode, createBuildContext } from "./fragment/block.ts";
import { InlineRegionCursor, InlineRegionState, type ResolvedInlineRegion } from "./inline/region.ts";
import { shiftTail } from "./primitives.ts";
import type { SyntaxProfile } from "./profile/types.ts";
import type { SourcePosition, SourceSpan } from "./source-view.ts";

export interface TextEdit extends SourceSpan {
  text: string;
}

export interface EditResult {
  changedSpan: SourceSpan;
}

export interface Document {
  readonly source: string;
  /** The document-owned tree. Edits mutate this value; callers must not morph it. */
  readonly tree: Root;

  edit: (edits: readonly TextEdit[]) => EditResult;
}

// Edit coordinates refer to the old source, so application and damage calculation share one forward pass.
function applyEdits(source: string, edits: readonly TextEdit[]): SourceChange {
  const parts: string[] = [];
  let cursor = 0;
  let delta = 0;
  for (const edit of edits) {
    if (edit.start < 0 || edit.end < edit.start || edit.end > source.length) {
      throw new RangeError(`Markdown edit [${edit.start}, ${edit.end}) is outside the document`);
    }
    if (edit.start < cursor) {
      throw new RangeError("Markdown edits must be sorted and must not overlap");
    }
    parts.push(source.slice(cursor, edit.start), edit.text);
    delta += edit.text.length - (edit.end - edit.start);
    cursor = edit.end;
  }
  parts.push(source.slice(cursor));
  return {
    changedSpan: { start: edits[0].start, end: cursor + delta },
    nextSource: parts.join(""),
    offsetDelta: delta,
  };
}

function buildTreeBlock(
  record: BlockRecord,
  regions: readonly ResolvedInlineRegion[],
  context: BlockBuildContext,
): TopLevelContent {
  context.cursor!.reset(regions);
  return buildBlockNode(record.tokenStart, context);
}

function shiftPositions(
  nodes: readonly object[],
  start: number,
  end: number,
  offsetDelta: number,
  lineDelta: number,
): void {
  for (let index = start; index < end; index++) {
    const { position, children } = nodes[index] as {
      children?: object[];
      position: SourcePosition;
    };
    position.start.offset += offsetDelta;
    position.start.line += lineDelta;
    position.end.offset += offsetDelta;
    position.end.line += lineDelta;
    if (children) {
      shiftPositions(children, 0, children.length, offsetDelta, lineDelta);
    }
  }
}

export class DocumentImpl implements Document {
  #blockScanner: BlockScanner;
  #profile: SyntaxProfile;
  #source: string;
  #regionState: InlineRegionState;
  #tree: Root = { type: "root", children: [] };

  constructor(source: string, profile: SyntaxProfile) {
    this.#profile = profile;
    this.#source = source;
    this.#blockScanner = new BlockScanner(profile.block);
    this.#blockScanner.scan(source);
    this.#regionState = new InlineRegionState(profile.inline, this.#blockScanner);
    this.#updateTree(this.#regionState.update(source));
  }

  get source(): string {
    return this.#source;
  }

  get tree(): Root {
    return this.#tree;
  }

  edit(edits: readonly TextEdit[]): EditResult {
    if (edits.length === 0) {
      return { changedSpan: { start: 0, end: 0 } };
    }
    const change = applyEdits(this.source, edits);

    const blockChange = this.#blockScanner.edit(change);
    const invalidatedBlocks = this.#regionState.update(change.nextSource, blockChange);
    this.#source = change.nextSource;
    this.#updateTree(invalidatedBlocks, blockChange, change.changedSpan.start);

    return { changedSpan: change.changedSpan };
  }

  #updateTree(invalidatedBlocks: readonly number[], change?: BlockScanChange, damageStart = 0): void {
    const records = this.#blockScanner.records;
    const regionsByBlock = this.#regionState.regionsByBlock;
    const root = this.#tree;
    const children = root.children;
    let rebuildStart = change?.stableBlockCount ?? 0;
    // A rescanned prefix with identical tokens can keep its tree when its source
    // and lookahead both end before the edit. Later offsets may have new line numbers.
    const matchedEnd = change?.oldRecordStart ?? 0;
    while (rebuildStart < matchedEnd && records[rebuildStart].dependencyEnd < damageStart) {
      rebuildStart++;
    }
    const firstChild = Math.min(rebuildStart, invalidatedBlocks[0] ?? rebuildStart);
    const startLine = children[firstChild - 1]?.position?.end.line ?? 1;
    const locator = this.#blockScanner.locator(startLine - 1);

    // Reuse one cursor across all rebuilt blocks; emitted nodes retain no build context.
    const context = createBuildContext(
      this.#source,
      this.#blockScanner,
      this.#profile.inline,
      locator,
      new InlineRegionCursor(),
    );

    const oldRebuildEnd = change?.oldRecordEnd ?? 0;
    const newRebuildEnd = change?.newRecordEnd ?? records.length;
    const suffixOffsetDelta = change?.offsetDelta ?? 0;

    // 1. Move the retained root children to their new indexes before filling the rebuilt range.
    shiftTail(children, oldRebuildEnd, newRebuildEnd);

    // 2. Rebuild earlier children affected by definition changes, then every child in the rescanned range.
    let invalidatedIndex = 0;
    while (
      invalidatedIndex < invalidatedBlocks.length &&
      invalidatedBlocks[invalidatedIndex] < newRebuildEnd
    ) {
      const index = invalidatedBlocks[invalidatedIndex++];
      if (index < rebuildStart) {
        children[index] = buildTreeBlock(records[index], regionsByBlock[index], context);
      }
    }
    for (let index = rebuildStart; index < newRebuildEnd; index++) {
      children[index] = buildTreeBlock(records[index], regionsByBlock[index], context);
    }

    // The scanner retains a suffix at a shared physical line start. Its columns stay
    // fixed, and every retained line shifts by the same number of lines as EOF.
    const end = locator.locationEnd();
    const lineDelta = root.position ? end.line - root.position.end.line : 0;
    const shifted = suffixOffsetDelta !== 0 || lineDelta !== 0;
    let retainedStart = newRebuildEnd;
    while (invalidatedIndex < invalidatedBlocks.length) {
      const index = invalidatedBlocks[invalidatedIndex++];
      if (retainedStart < index && shifted) {
        shiftPositions(children, retainedStart, index, suffixOffsetDelta, lineDelta);
      }
      children[index] = buildTreeBlock(records[index], regionsByBlock[index], context);
      retainedStart = index + 1;
    }
    if (retainedStart < children.length && shifted) {
      shiftPositions(children, retainedStart, children.length, suffixOffsetDelta, lineDelta);
    }
    root.position = {
      start: {
        line: 1,
        column: 1,
        offset: 0,
      },
      end,
    };
  }
}
