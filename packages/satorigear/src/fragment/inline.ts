import type { PhrasingContent, Text } from "mdast";
import { trimLineWhitespaceEnd } from "../block/lines.ts";
import { BlockKind, paddedLineFeed } from "../constants/block.ts";
import { InlineKind, InlineRole } from "../constants/inline.ts";
import {
  inlineTokenCount,
  inlineTokenEnd,
  inlineTokenKind,
  inlineTokenStart,
  type InlineTokenStream,
} from "../inline/tokens.ts";
import type { InlineProfile } from "../inline/profile.ts";
import type { SourceLocator, SourcePosition, SourceSpan, SourceView } from "../source-view.ts";
import type { BlockBuildContext } from "./block.ts";

type InlineNonText = Exclude<PhrasingContent, Text>;

export interface InlineBuildContext {
  profile: InlineProfile;
  // Recursive builders publish the next token here; a child range stops at its closer.
  tokenIndex: number;
  locator: SourceLocator;
  // Table splitting preserves `\|`; inline code removes that structural escape.
  tableCell: boolean;
  tokens: InlineTokenStream;
  view: SourceView;
}

export interface InlineFragment {
  children: PhrasingContent[];
}

interface InlineOutput extends InlineFragment {
  // End of consumed text in view coordinates, including the pending text child.
  end: number;
  // The text child is published immediately; only its source end remains pending.
  pendingText: Text | undefined;
  // Text before this boundary can contain whitespace produced by decoding.
  literalStart: number;
}

export type InlineLeafBuilder = (
  tokenIndex: number,
  position: SourcePosition,
  context: InlineBuildContext,
) => InlineNonText;

export type InlineTextBuilder = (
  tokenIndex: number,
  context: InlineBuildContext,
) => string;

export type InlinePairBuilder = (
  openToken: number,
  closeToken: number,
  position: SourcePosition,
  children: PhrasingContent[],
  context: InlineBuildContext,
) => InlineNonText;

export type InlineTokenDecorator = (
  tokenIndex: number,
  sourceSpan: SourceSpan,
  context: InlineBuildContext,
  target: InlineFragment,
) => boolean;

export type InlineBuilder =
  | InlineLeafBuilder
  | InlinePairBuilder
  | InlineTextBuilder
  | InlineTokenDecorator;

function appendText(
  context: InlineBuildContext,
  output: InlineOutput,
  value: string,
  start: number,
  end: number,
  literal: boolean,
): void {
  if (output.pendingText === void 0 || "attributes" in output.pendingText) {
    const startLocation = context.locator.locationAt(context.view.mapOffset(start));
    const text: Text = {
      type: "text",
      value,
      position: {
        start: startLocation,
        end: startLocation,
      },
    };
    output.children.push(text);
    output.pendingText = text;
    output.literalStart = 0;
  }
  else {
    output.pendingText.value += value;
  }
  if (!literal) {
    output.literalStart = output.pendingText.value.length;
  }
  output.end = end;
}

function finishText(context: InlineBuildContext, output: InlineOutput): void {
  if (output.pendingText) {
    output.pendingText.position!.end = context.locator.locationAt(
      context.view.mapEnd(output.end),
    );
  }
}

function appendGap(context: InlineBuildContext, output: InlineOutput, start: number, end: number): void {
  const value = context.view.text.slice(start, end);
  appendText(context, output, value, start, end, true);
}

function appendTrimmedGap(context: InlineBuildContext, output: InlineOutput, end: number): void {
  if (end > output.end) {
    const gapEnd = trimLineWhitespaceEnd(context.view.text, output.end, end);
    if (gapEnd > output.end) {
      appendGap(context, output, output.end, gapEnd);
      return;
    }
  }
  if (output.pendingText) {
    const value = output.pendingText.value;
    const trimmedEnd = trimLineWhitespaceEnd(value, output.literalStart, value.length);
    if (trimmedEnd < value.length) {
      // Removing an all-whitespace pending gap must also move its source start.
      if (trimmedEnd === 0) {
        output.pendingText.position!.start = context.locator.locationAt(
          context.view.mapOffset(output.end),
        );
      }
      output.pendingText.value = value.slice(0, trimmedEnd);
      output.end -= value.length - trimmedEnd;
    }
  }
}

// Text builders and decorators can change the preceding text. Finish their run at the next node boundary.
function appendTextRange(context: InlineBuildContext, output: InlineOutput, trimEnd: boolean): void {
  let index = context.tokenIndex;
  const end = inlineTokenCount(context.tokens);
  while (index < end) {
    const kind = inlineTokenKind(context.tokens, index);
    if (kind >= InlineRole.Leaf && kind < InlineRole.Decorate) {
      break;
    }
    const childStart = inlineTokenStart(context.tokens, index);
    if (kind < InlineRole.Leaf) {
      const childEnd = inlineTokenEnd(context.tokens, index);
      if (kind === InlineKind.Newline) {
        appendTrimmedGap(context, output, childStart);
        appendText(context, output, "\n", childStart, childEnd, false);
      }
      else {
        if (childStart > output.end) {
          appendGap(context, output, output.end, childStart);
        }
        const build = context.profile.builders[kind] as InlineTextBuilder;
        appendText(context, output, build(index, context), childStart, childEnd, kind === InlineKind.LiteralText);
      }
      index++;
      continue;
    }
    const childEnd = inlineTokenEnd(context.tokens, index);
    finishText(context, output);
    const sourceStart = context.view.mapOffset(childStart);
    const sourceSpan = {
      start: sourceStart,
      end: childStart === childEnd ? sourceStart : context.view.mapEnd(childEnd),
    };
    const decorate = context.profile.builders[kind] as InlineTokenDecorator;
    if (decorate(index, sourceSpan, context, output)) {
      // A decorator can change the last child. Continue appending text only if that child is a text node.
      const previous = output.children.at(-1);
      output.pendingText = previous?.type === "text" ? previous as Text : void 0;
      output.end = childEnd;
    }
    index++;
  }
  const contentEnd = index < end ? inlineTokenStart(context.tokens, index) : context.view.text.length;
  // Trailing whitespace is trimmed only at the end of the outer fragment.
  if (trimEnd && index === end) {
    appendTrimmedGap(context, output, contentEnd);
    if (output.pendingText && !output.pendingText.value) {
      output.children.pop();
    }
  }
  else if (contentEnd > output.end) {
    appendGap(context, output, output.end, contentEnd);
  }
  finishText(context, output);
  output.end = contentEnd;
  context.tokenIndex = index;
}

function buildLiteral(context: InlineBuildContext, start: number, end: number): Text {
  return {
    type: "text",
    value: context.view.text.slice(start, end),
    position: context.locator.positionAt(context.view.mapOffset(start), context.view.mapEnd(end)),
  };
}

function buildFragment(context: InlineBuildContext, cursor: number, closer: InlineKind): InlineFragment {
  const trimEnd = closer === InlineKind.None;
  const tokens = context.tokens;
  const end = inlineTokenCount(tokens);
  let children: PhrasingContent[] | undefined;
  let output: InlineOutput | undefined;
  while (context.tokenIndex < end) {
    const index = context.tokenIndex;
    const kind = inlineTokenKind(tokens, index);
    if (kind === closer) {
      break;
    }
    if (kind < InlineRole.Leaf || kind >= InlineRole.Decorate) {
      if (output) {
        output.end = cursor;
        output.pendingText = void 0;
        output.literalStart = 0;
      }
      else {
        output = {
          children: children ??= [],
          end: cursor,
          pendingText: void 0,
          literalStart: 0,
        };
      }
      appendTextRange(context, output, trimEnd);
      cursor = output.end;
      continue;
    }
    const startOffset = inlineTokenStart(tokens, index);
    if (cursor < startOffset) {
      const node = buildLiteral(context, cursor, startOffset);
      // The node below always follows, so pushing into an empty array is cheaper than growing [node] again.
      children ??= [];
      children.push(node);
    }
    const sourceStart = context.view.mapOffset(startOffset);
    const start = context.locator.locationAt(sourceStart);
    let nested: PhrasingContent[] | undefined;
    if (kind >= InlineRole.Pair) {
      const start = inlineTokenEnd(tokens, index);
      const next = index + 1;
      context.tokenIndex = next;
      if (inlineTokenKind(tokens, next) === kind + 1) {
        const end = inlineTokenStart(tokens, next);
        nested = end <= start ? [] : [
          buildLiteral(context, start, end),
        ];
      }
      else {
        nested = buildFragment(context, start, kind + 1).children;
      }
    }
    const close = context.tokenIndex++;
    const endOffset = inlineTokenEnd(tokens, close);
    const position = {
      start,
      end: context.locator.locationAt(
        startOffset === endOffset ? sourceStart : context.view.mapEnd(endOffset),
      ),
    };
    const build = context.profile.builders[kind];
    const node = nested
      ? (build as InlinePairBuilder)(index, close, position, nested, context)
      : (build as InlineLeafBuilder)(index, position, context);
    children?.push(node) ?? (
      children = [node]
    );
    cursor = endOffset;
  }
  let tail = context.tokenIndex < end ? inlineTokenStart(tokens, context.tokenIndex) : context.view.text.length;
  if (cursor < tail && trimEnd) {
    tail = trimLineWhitespaceEnd(context.view.text, cursor, tail);
  }
  if (cursor < tail) {
    const node = buildLiteral(context, cursor, tail);
    children?.push(node) ?? (
      children = [node]
    );
  }
  return output ?? {
    children: children ??= [],
  };
}

function buildLiteralChunk(
  context: BlockBuildContext,
  chunkStart: number,
  chunkEnd: number,
  text: string,
): InlineFragment {
  const trimmedEnd = trimLineWhitespaceEnd(context.source, chunkStart, chunkEnd);
  return {
    children: trimmedEnd <= chunkStart
      ? []
      : [{
        type: "text",
        value: trimmedEnd === chunkEnd ? text : context.source.slice(chunkStart, trimmedEnd),
        position: context.locator.positionAt(chunkStart, trimmedEnd),
      }],
  };
}

export function buildInlineFragment(tokenStart: number, context: BlockBuildContext): InlineFragment {
  let tokens: InlineTokenStream;
  let view: SourceView;

  if (context.cursor) {
    const region = context.cursor.take(tokenStart);
    if (!region) {
      return {
        children: [],
      };
    }
    tokens = region.tokens;
    view = region;
    if (tokens.length === 0 && typeof view.mappings === "number") {
      return buildLiteralChunk(context, view.mappings, view.mappings + view.text.length, view.text);
    }
  }
  else {
    const blockTokens = context.structure.tokens;
    const nodeLength = blockTokens.nodeLength(tokenStart);
    if (nodeLength <= 1 || blockTokens.kind(tokenStart + 1) !== BlockKind.InlineChunk) {
      return {
        children: [],
      };
    }

    const hasPaddedLineFeed = blockTokens.value(tokenStart) === paddedLineFeed;
    if (nodeLength === 2) {
      const chunkStart = blockTokens.start(tokenStart + 1);
      const chunkEnd = blockTokens.end(tokenStart + 1);
      const text = context.source.slice(chunkStart, chunkEnd);
      tokens = context.profile.tokenize(
        text,
        hasPaddedLineFeed,
        hasPaddedLineFeed ? void 0 : chunkStart,
      );
      if (tokens.length === 0) {
        return buildLiteralChunk(context, chunkStart, chunkEnd, text);
      }
      view = context.view;
      view.mappings = chunkStart;
      view.text = text;
    }
    else {
      view = context.view;
      view.reset(context.source, blockTokens, tokenStart, nodeLength);
      tokens = context.profile.tokenize(
        view.text,
        hasPaddedLineFeed,
        hasPaddedLineFeed ? void 0 : view.mappings,
      );
    }
    if (tokens.length) {
      tokens = context.profile.resolve(view.text, tokens, blockTokens, true);
    }
  }

  context.tokens = tokens;
  context.view = view;

  if (tokens.length === 0) {
    const end = trimLineWhitespaceEnd(view.text, 0, view.text.length);
    return {
      children: end <= 0 ? [] : [
        buildLiteral(context, 0, end),
      ],
    };
  }
  context.tokenIndex = 0;
  return buildFragment(context, 0, InlineKind.None);
}
