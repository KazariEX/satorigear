import type { FootnoteDefinition } from "mdast";
import { IndentedLine, isBlankLine, trimLineWhitespaceStart } from "../../block/lines.ts";
import { BlockKind } from "../../constants/block.ts";
import { Character } from "../../constants/character.ts";
import { InlineKind } from "../../constants/inline.ts";
import { buildBlockChildren } from "../../fragment/block.ts";
import { decodeString } from "../../inline/decode.ts";
import { inlineTokenText } from "../../inline/tokens.ts";
import { isSpaceTabOrLineEnding, normalizeIdentifier } from "../utils.ts";
import type { SyntaxFeature } from "../types.ts";

const footnoteDefinitionHead = "footnote\0";

interface FootnoteLabel {
  end: number;
  definitionKey: string;
}

interface FootnoteDefinitionFields {
  label: string;
  normalizedLabel: string;
}

function footnoteLabelEnd(source: string, start: number, limit: number): number | undefined {
  if (
    source.charCodeAt(start) !== Character.LeftSquareBracket ||
    source.charCodeAt(start + 1) !== Character.CircumflexAccent
  ) {
    return;
  }
  const labelStart = start + 2;
  let offset = labelStart;
  while (offset < limit) {
    const code = source.charCodeAt(offset);
    if (isSpaceTabOrLineEnding(code)) {
      return;
    }
    if (code === Character.ReverseSolidus && offset + 1 < limit) {
      if (isSpaceTabOrLineEnding(source.charCodeAt(offset + 1))) {
        return;
      }
      offset += 2;
    }
    else if (code === Character.RightSquareBracket) {
      return offset > labelStart ? offset + 1 : void 0;
    }
    else {
      if (code === Character.LeftSquareBracket) {
        return;
      }
      offset++;
    }
    if (offset - labelStart > 999) {
      return;
    }
  }
}

export function footnoteLabelAt(
  source: string,
  start: number,
  limit: number,
): FootnoteLabel | undefined {
  const end = footnoteLabelEnd(source, start, limit);
  if (end !== void 0) {
    const label = source.slice(start + 2, end - 1);
    return {
      end,
      definitionKey: footnoteDefinitionHead + normalizeIdentifier(label),
    };
  }
}

function definitionMarkerEnd(source: string, start: number, lineEnd: number): number | undefined {
  const end = footnoteLabelEnd(source, start, lineEnd);
  if (end !== void 0 && source.charCodeAt(end) === Character.Colon) {
    return end + 1;
  }
}

export const feature: SyntaxFeature = {
  block: {
    builds: [
      {
        token: BlockKind.FootnoteDefinitionOpen,
        build(tokenStart, context) {
          const tokens = context.structure.tokens;
          const close = tokenStart + tokens.nodeLength(tokenStart) - 1;
          const start = context.locator.locationAt(tokens.start(tokenStart));
          const children = buildBlockChildren<FootnoteDefinition["children"][number]>(tokenStart, context);
          // This rule only builds openers emitted with their parsed definition fields.
          const fields = tokens.value<FootnoteDefinitionFields>(tokenStart)!;
          return {
            type: "footnoteDefinition",
            identifier: fields.normalizedLabel,
            label: decodeString(fields.label),
            children,
            position: {
              start,
              end: context.locator.locationAt(tokens.end(close)),
            },
          };
        },
      },
    ],
    starts: [
      {
        codes: [
          Character.LeftSquareBracket,
        ],
        unwrap(source, lines, index, contentOffset, target) {
          const lineEnd = lines.end(index);
          const markerEnd = definitionMarkerEnd(source, contentOffset, lineEnd);
          if (markerEnd === void 0) {
            return false;
          }
          target.resetFrom(lines, index, trimLineWhitespaceStart(source, markerEnd, lineEnd), 0);
          return true;
        },
        interrupt(source, lines, index, contentOffset) {
          return definitionMarkerEnd(source, contentOffset, lines.end(index)) !== void 0;
        },
        start(source, lines, tokens, start, contentOffset, context) {
          const lineEnd = lines.end(start);
          const markerEnd = definitionMarkerEnd(source, contentOffset, lineEnd);
          if (markerEnd === void 0) {
            return;
          }
          const bodyStart = trimLineWhitespaceStart(source, markerEnd, lineEnd);
          const definitionLines = context.createLineView(lines, start, bodyStart, 0);
          let index = start + 1;
          let lazyParagraph: boolean | undefined;
          while (index < lines.length) {
            const line = definitionLines.pushAfterColumns(source, lines, index, 4);
            if (line === IndentedLine.Blank) {
              definitionLines.pushFrom(lines, index);
              lazyParagraph = false;
              index++;
              continue;
            }
            if (line === IndentedLine.Appended) {
              lazyParagraph = void 0;
              index++;
              continue;
            }
            lazyParagraph ??= context.endsWithParagraphLeaf(source, definitionLines, definitionLines.length - 1);
            if (
              !lazyParagraph ||
              !lines.lazy(index) &&
              context.startsInterruptingBlock(source, lines, index, line)
            ) {
              break;
            }
            definitionLines.pushLazy(lines, index);
            index++;
          }
          while (
            definitionLines.length > 0 &&
            isBlankLine(source, definitionLines, definitionLines.length - 1)
          ) {
            definitionLines.pop();
          }
          const label = source.slice(contentOffset + 2, markerEnd - 2);
          const normalizedLabel = normalizeIdentifier(label);
          tokens.push(
            BlockKind.FootnoteDefinitionOpen,
            contentOffset,
            markerEnd,
            {
              definitionKey: footnoteDefinitionHead + normalizedLabel,
              value: {
                label,
                normalizedLabel,
              },
            },
          );
          context.scanBlockLines(source, definitionLines, tokens);
          const end = definitionLines.length > 0
            ? definitionLines.next(definitionLines.length - 1)
            : markerEnd;
          tokens.push(BlockKind.FootnoteDefinitionClose, end, end);
          return index;
        },
      },
    ],
  },
  inline: {
    builds: [
      {
        kind: "leaf",
        token: InlineKind.FootnoteReference,
        build(tokenIndex, position, context) {
          const label = inlineTokenText(context.view.text, context.tokens, tokenIndex, 2, 1);
          return {
            type: "footnoteReference",
            identifier: normalizeIdentifier(label),
            label: decodeString(label),
            position,
          };
        },
      },
    ],
  },
};
