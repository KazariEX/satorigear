import type { List, ListItem } from "mdast";
import { type BlockLines, IndentedLine, isBlankLine, lineIndentOffset, tabWidthAt } from "../../block/lines.ts";
import { BlockKind } from "../../constants/block.ts";
import { Character } from "../../constants/character.ts";
import { type BlockNodeBuilder, buildBlockChildren } from "../../fragment/block.ts";
import { cloneLocation, type SourceLocation } from "../../source-view.ts";
import { isAsciiDigit, isAsciiWhitespace } from "../utils.ts";
import { isThematicBreak } from "./break.ts";
import type { BlockStart } from "../../block/profile.ts";
import type { BlockTokenStream } from "../../block/tokens.ts";
import type { SyntaxFeature } from "../types.ts";

interface ListMarker {
  offset: number;
  end: number;
  hasContent: boolean;
  contentOffset: number;
  contentIndent: number;
  contentPrefixColumns: number;
  delimiter: number;
}

const enum ParagraphLeafState {
  No,
  Yes,
  Unknown,
}

// Interrupting list items require content. Ordered items must also start at one.
const interruptingMarker = /(?:[*+-]|0{0,8}1[.)])[ \t]+[^ \t\r\n]/y;

function listMarkerAt(
  source: string,
  lines: BlockLines,
  index: number,
  contentOffset: number,
): ListMarker | undefined {
  if (contentOffset < 0) {
    return;
  }
  const marker = source.charCodeAt(contentOffset);
  const lineEnd = lines.end(index);
  let delimiter: number;
  let markerEnd = contentOffset + 1;
  if (
    marker === Character.HyphenMinus ||
    marker === Character.PlusSign ||
    marker === Character.Asterisk
  ) {
    delimiter = marker;
  }
  else {
    if (!isAsciiDigit(marker)) {
      return;
    }
    while (
      markerEnd < lineEnd &&
      markerEnd - contentOffset < 9 &&
      isAsciiDigit(source.charCodeAt(markerEnd))
    ) {
      markerEnd++;
    }
    delimiter = source.charCodeAt(markerEnd);
    if (delimiter !== Character.FullStop && delimiter !== Character.RightParenthesis) {
      return;
    }
    markerEnd++;
  }

  const padding = source.charCodeAt(markerEnd);
  if (markerEnd < lineEnd && padding !== Character.Space && padding !== Character.CharacterTabulation) {
    return;
  }

  const markerColumn = lines.prefixColumns(index) + markerEnd - lines.start(index);
  let contentIndent = markerColumn + 1;
  let contentStart = markerEnd;
  let hasContent = false;
  let prefixColumns = 0;
  if (markerEnd < lineEnd) {
    const firstPaddingColumns = padding === Character.CharacterTabulation ? tabWidthAt(source, markerEnd) : 1;
    let column = markerColumn + firstPaddingColumns;
    contentStart++;
    while (contentStart < lineEnd) {
      const code = source.charCodeAt(contentStart);
      if (code === Character.Space) {
        column++;
      }
      else if (code === Character.CharacterTabulation) {
        column += tabWidthAt(source, contentStart);
      }
      else {
        // After list padding, a thematic break must continue with the same marker.
        if (code === marker && isThematicBreak(source, lines, index, contentOffset)) {
          return;
        }
        break;
      }
      contentStart++;
    }
    hasContent = contentStart < lineEnd;
    if (hasContent && column - markerColumn <= 4) {
      contentIndent = column;
    }
    else {
      contentStart = markerEnd + 1;
      prefixColumns = firstPaddingColumns - 1;
    }
  }
  return {
    offset: contentOffset,
    end: markerEnd,
    hasContent,
    contentOffset: contentStart,
    contentIndent,
    contentPrefixColumns: prefixColumns,
    delimiter,
  };
}

interface TaskListMarker {
  checked: boolean;
  contentStart: number;
}

function taskListMarkerAt(source: string, start: number, end: number): TaskListMarker | undefined {
  while (source.charCodeAt(start) === Character.Space) {
    start++;
  }
  if (source.charCodeAt(start++) !== Character.LeftSquareBracket) {
    return;
  }
  const state = source.charCodeAt(start++);
  const checked = state === Character.LatinCapitalLetterX || state === Character.LatinSmallLetterX;
  if (!checked && !isAsciiWhitespace(state)) {
    return;
  }
  if (source.charCodeAt(start++) !== Character.RightSquareBracket) {
    return;
  }
  if (start >= end) {
    return;
  }
  const whitespace = source.charCodeAt(start++);
  if (!isAsciiWhitespace(whitespace)) {
    return;
  }
  if (
    whitespace === Character.CarriageReturn &&
    source.charCodeAt(start) === Character.LineFeed
  ) {
    start++;
  }
  return {
    checked,
    contentStart: start,
  };
}

function hasTaskListContent(
  source: string,
  tokens: BlockTokenStream,
  firstChunk: number,
  contentStart: number,
): boolean {
  const tokenEnd = firstChunk - 1 + tokens.nodeLength(firstChunk - 1);
  for (let token = firstChunk; token < tokenEnd; token++) {
    const start = token === firstChunk ? contentStart : tokens.start(token);
    const end = tokens.end(token);
    for (let offset = start; offset < end; offset++) {
      if (!isAsciiWhitespace(source.charCodeAt(offset))) {
        return true;
      }
    }
  }
  return false;
}

const buildListItem: BlockNodeBuilder<ListItem> = (tokenStart, context) => {
  const tokens = context.structure.tokens;
  const markerKind = tokens.kind(tokenStart);
  const close = tokenStart + tokens.nodeLength(tokenStart) - 1;
  const start = context.locator.locationAt(tokens.start(tokenStart));
  const children = buildBlockChildren<ListItem["children"][number]>(tokenStart, context);
  return {
    type: "listItem",
    checked: markerKind === BlockKind.CheckedTaskItemOpen
      ? true
      : markerKind === BlockKind.UncheckedTaskItemOpen ? false : null,
    spread: tokens.kind(close) === BlockKind.ListItemSpreadClose,
    children,
    position: {
      start,
      end: children.length
        ? cloneLocation(children.at(-1)!.position!.end as SourceLocation)
        : context.locator.locationAt(tokens.end(close)),
    },
  };
};

function listStartNumber(
  source: string,
  tokens: BlockTokenStream,
  tokenStart: number,
): number {
  // The ordered marker span is exactly its digits plus one delimiter character.
  const digits = source.slice(tokens.start(tokenStart), tokens.end(tokenStart) - 1);
  return Number(digits);
}

function createBuildList(ordered: boolean): BlockNodeBuilder<List> {
  return (tokenStart, context) => {
    const tokens = context.structure.tokens;
    const close = tokenStart + tokens.nodeLength(tokenStart) - 1;
    const start = context.locator.locationAt(tokens.start(tokenStart));
    const children = buildBlockChildren<ListItem>(tokenStart, context);
    return {
      type: "list",
      ordered,
      start: ordered ? listStartNumber(context.source, tokens, tokenStart) : null,
      spread: tokens.kind(close) === BlockKind.ListSpreadClose,
      children,
      position: {
        start,
        end: cloneLocation(children.at(-1)!.position!.end as SourceLocation),
      },
    };
  };
}

const listStart: BlockStart = (source, lines, tokens, start, contentOffset, context) => {
  let marker = listMarkerAt(source, lines, start, contentOffset);
  if (!marker) {
    return;
  }
  const delimiter = marker.delimiter;
  const ordered = delimiter === Character.FullStop || delimiter === Character.RightParenthesis;
  const listOpen = ordered ? BlockKind.OrderedListOpen : BlockKind.UnorderedListOpen;
  tokens.push(listOpen, marker.offset, marker.end);
  let index = start;
  let listEnd = marker.end;
  let listSpread = false;
  let trailingBlank = false;
  // Sibling items share this visitor. A nested list gets its own scan state.
  let itemLines: BlockLines;
  let itemSpread: boolean;
  let previousEnd: number;
  const visit = (lineStart: number, lineEnd: number): void => {
    // A previous child can consume the blank that separates its successor.
    itemSpread ||= previousEnd >= 0 && (
      lineStart > previousEnd || isBlankLine(source, itemLines, previousEnd - 1)
    );
    previousEnd = lineEnd;
  };
  while (marker?.delimiter === delimiter) {
    let sibling: ListMarker | undefined;
    // A trailing blank affects the list only when another sibling follows it.
    listSpread ||= trailingBlank;
    trailingBlank = false;
    tokens.push(BlockKind.ListItemOpen, marker.offset, marker.end);
    itemLines = lines.child(index, marker.contentOffset, marker.contentPrefixColumns);
    let hasContent = marker.hasContent;
    // Probe the paragraph leaf only when an underindented line needs lazy continuation.
    let paragraphLeaf = hasContent ? ParagraphLeafState.Unknown : ParagraphLeafState.No;
    index++;
    for (; index < lines.length; index++) {
      if (!lines.lazy(index)) {
        const line = itemLines.pushAfterColumns(source, lines, index, marker.contentIndent);
        if (line === IndentedLine.Blank) {
          if (!hasContent) {
            trailingBlank = true;
            index++;
            sibling = index < lines.length
              ? listMarkerAt(source, lines, index, lineIndentOffset(source, lines, index))
              : void 0;
            break;
          }
          itemLines.pushFrom(lines, index);
          trailingBlank = true;
          paragraphLeaf = ParagraphLeafState.No;
          continue;
        }
        if (line === IndentedLine.Appended) {
          trailingBlank = false;
          hasContent = true;
          paragraphLeaf = ParagraphLeafState.Unknown;
          continue;
        }
        // Only underindented content reaches here, so any marker starts a sibling item.
        const candidate = listMarkerAt(source, lines, index, line);
        if (candidate) {
          sibling = candidate;
          break;
        }
        if (paragraphLeaf === ParagraphLeafState.Unknown) {
          paragraphLeaf = context.endsWithParagraphLeaf(source, itemLines, itemLines.length - 1)
            ? ParagraphLeafState.Yes
            : ParagraphLeafState.No;
        }
        if (
          paragraphLeaf === ParagraphLeafState.No ||
          context.startsInterruptingBlock(source, lines, index, line)
        ) {
          break;
        }
      }
      itemLines.pushFrom(lines, index, void 0, void 0, true);
    }
    previousEnd = -1;
    itemSpread = false;
    context.scanBlockLines(source, itemLines, tokens, 0, visit);
    // Close positions exclude the terminal line ending; outer list scans retain it.
    const itemEnd = itemLines.length ? itemLines.end(itemLines.length - 1) : marker.end;
    // A frame's blank-separation summary is known only when its close is emitted.
    tokens.push(itemSpread ? BlockKind.ListItemSpreadClose : BlockKind.ListItemClose, itemEnd, itemEnd);
    listEnd = itemEnd;
    marker = sibling;
  }
  tokens.push(listSpread ? BlockKind.ListSpreadClose : BlockKind.ListClose, listEnd, listEnd);
  return index;
};

const taskListStart: BlockStart = (source, lines, tokens, start, contentOffset, context) => {
  const listToken = tokens.length;
  const nextLine = listStart(source, lines, tokens, start, contentOffset, context);
  if (nextLine === void 0) {
    return;
  }
  // List node lengths jump over nested frames; task variants refine direct item kinds in place.
  for (let item = listToken + 1; item < tokens.length - 1; item += tokens.nodeLength(item)) {
    let paragraph = item + 1;
    let contentKind = tokens.kind(paragraph);
    // Link definition leaves do not count as the item's first content block.
    while (contentKind === BlockKind.DirectNode && tokens.node(paragraph)?.type === "definition") {
      paragraph += tokens.nodeLength(paragraph);
      contentKind = tokens.kind(paragraph);
    }
    if (contentKind !== BlockKind.ParagraphOpen) {
      continue;
    }
    const firstChunk = paragraph + 1;
    const marker = taskListMarkerAt(
      source,
      tokens.start(firstChunk),
      tokens.end(firstChunk),
    );
    if (!marker || !hasTaskListContent(source, tokens, firstChunk, marker.contentStart)) {
      continue;
    }
    tokens.setKind(
      item,
      marker.checked ? BlockKind.CheckedTaskItemOpen : BlockKind.UncheckedTaskItemOpen,
    );
    tokens.setStart(firstChunk, marker.contentStart);
  }
  return nextLine;
};

export function feature(taskList = false): SyntaxFeature {
  return {
    block: {
      builds: [
        {
          token: [
            BlockKind.ListItemOpen,
            BlockKind.UncheckedTaskItemOpen,
            BlockKind.CheckedTaskItemOpen,
          ],
          build: buildListItem,
        },
        {
          token: BlockKind.UnorderedListOpen,
          build: createBuildList(false),
        },
        {
          token: BlockKind.OrderedListOpen,
          build: createBuildList(true),
        },
      ],
      starts: [
        {
          codes: [
            Character.Asterisk,
            Character.PlusSign,
            Character.HyphenMinus,
            Character.DigitZero,
            Character.DigitOne,
            Character.DigitTwo,
            Character.DigitThree,
            Character.DigitFour,
            Character.DigitFive,
            Character.DigitSix,
            Character.DigitSeven,
            Character.DigitEight,
            Character.DigitNine,
          ],
          unwrap(source, lines, index, contentOffset) {
            const marker = listMarkerAt(source, lines, index, contentOffset);
            if (marker) {
              return lines.child(index, marker.contentOffset, marker.contentPrefixColumns);
            }
          },
          interrupt(source, lines, index, contentOffset) {
            interruptingMarker.lastIndex = contentOffset;
            return interruptingMarker.test(source) && interruptingMarker.lastIndex <= lines.end(index);
          },
          start: taskList ? taskListStart : listStart,
        },
      ],
    },
  };
}
