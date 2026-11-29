import type { FootnoteDefinition } from "mdast";
import { IndentedLine, isBlankLine, trimLineWhitespaceStart } from "../../../block/lines.ts";
import { BlockKind } from "../../../constants/block.ts";
import { Character } from "../../../constants/character.ts";
import { buildBlockChildren } from "../../../fragment/block.ts";
import { decodeString } from "../../../inline/decode.ts";
import { normalizeIdentifier } from "../../utils.ts";
import { footnoteDefinitionPrefix, footnoteLabelEnd } from "./shared.ts";
import type { BlockFeature } from "../../../block/profile.ts";

interface FootnoteDefinitionFields {
  label: string;
  normalizedLabel: string;
}

function definitionMarkerEnd(source: string, start: number, lineEnd: number): number | undefined {
  const end = footnoteLabelEnd(source, start, lineEnd);
  if (end !== void 0 && source.charCodeAt(end) === Character.Colon) {
    return end + 1;
  }
}

export const blockBuilds: BlockFeature["builds"] = [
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
];

export const blockStarts: BlockFeature["starts"] = [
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
          definitionKey: footnoteDefinitionPrefix + normalizedLabel,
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
];
