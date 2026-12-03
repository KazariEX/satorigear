import type { Heading } from "mdast";
import { trimLineWhitespaceEnd, trimLineWhitespaceStart } from "../../block/lines.ts";
import { BlockKind } from "../../constants/block.ts";
import { Character } from "../../constants/character.ts";
import { buildInlineFragment } from "../../fragment/inline.ts";
import type { SyntaxFeature } from "../types.ts";

function atxMarkerEnd(source: string, markerOffset: number, lineEnd: number): number {
  let markerEnd = markerOffset + 1;
  while (
    markerEnd < lineEnd &&
    markerEnd - markerOffset < 6 &&
    source.charCodeAt(markerEnd) === Character.NumberSign
  ) {
    markerEnd++;
  }
  if (markerEnd < lineEnd) {
    const code = source.charCodeAt(markerEnd);
    if (code !== Character.Space && code !== Character.CharacterTabulation) {
      return 0;
    }
  }
  return markerEnd;
}

export function setextMarkerAt(
  source: string,
  marker: number,
  markerOffset: number,
  lineEnd: number,
): number | undefined {
  if (marker !== Character.EqualsSign && marker !== Character.HyphenMinus) {
    return;
  }
  let offset = markerOffset + 1;
  while (offset < lineEnd && source.charCodeAt(offset) === marker) {
    offset++;
  }
  offset = trimLineWhitespaceStart(source, offset, lineEnd);
  return offset === lineEnd ? marker : void 0;
}

export const feature: SyntaxFeature = {
  block: {
    builds: [
      {
        token: [
          BlockKind.Heading1Open,
          BlockKind.Heading2Open,
          BlockKind.Heading3Open,
          BlockKind.Heading4Open,
          BlockKind.Heading5Open,
          BlockKind.Heading6Open,
        ],
        build(tokenStart, context) {
          const tokens = context.structure.tokens;
          const start = context.locator.locationAt(tokens.start(tokenStart));
          const inline = buildInlineFragment(tokenStart, context);
          const result: Heading = {
            type: "heading",
            depth: tokens.kind(tokenStart) - BlockKind.Heading1Open + 1 as Heading["depth"],
            children: inline.children,
            position: {
              start,
              end: context.locator.locationAt(tokens.end(tokenStart)),
            },
          };
          if (inline.attributes) {
            result.attributes = inline.attributes;
          }
          return result;
        },
      },
    ],
    starts: [
      {
        codes: [
          Character.NumberSign,
        ],
        interrupt(source, lines, index, contentOffset) {
          return atxMarkerEnd(source, contentOffset, lines.end(index)) > 0;
        },
        start(source, lines, tokens, start, contentOffset) {
          const lineEnd = lines.end(start);
          const markerEnd = atxMarkerEnd(source, contentOffset, lineEnd);
          if (markerEnd <= 0) {
            return;
          }
          const contentStart = trimLineWhitespaceStart(source, markerEnd, lineEnd);
          let contentEnd = trimLineWhitespaceEnd(source, contentStart, lineEnd);
          let closer = contentEnd;
          let code = source.charCodeAt(closer - 1);
          while (closer > contentStart && code === Character.NumberSign) {
            closer--;
            code = source.charCodeAt(closer - 1);
          }
          if (
            closer < contentEnd && (
              closer === contentStart || code === Character.Space || code === Character.CharacterTabulation
            )
          ) {
            contentEnd = trimLineWhitespaceEnd(source, contentStart, closer);
          }
          tokens.pushInlineFrame(
            BlockKind.Heading1Open + markerEnd - contentOffset - 1,
            contentOffset,
            lineEnd,
            contentStart,
            contentEnd,
          );
          return start + 1;
        },
      },
    ],
  },
};
