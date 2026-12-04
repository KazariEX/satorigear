import type { Heading } from "mdast";
import { trimLineWhitespaceEnd, trimLineWhitespaceStart } from "../../block/lines.ts";
import { BlockKind } from "../../constants/block.ts";
import { Character } from "../../constants/character.ts";
import { buildInlineFragment } from "../../fragment/inline.ts";
import type { SyntaxFeature } from "../types.ts";

function atxMarkerEnd(source: string, markerOffset: number, lineEnd: number): number {
  let markerEnd = markerOffset + 1;
  let code = source.charCodeAt(markerEnd);
  while (
    markerEnd < lineEnd &&
    markerEnd - markerOffset < 6 &&
    code === Character.NumberSign
  ) {
    code = source.charCodeAt(++markerEnd);
  }
  return (
    markerEnd < lineEnd &&
    code !== Character.Space &&
    code !== Character.CharacterTabulation
  ) ? 0
    : markerEnd;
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
  let code = source.charCodeAt(offset);
  while (offset < lineEnd && code === marker) {
    code = source.charCodeAt(++offset);
  }
  // The run's last read already tells whether trailing whitespace remains.
  if (code === Character.Space || code === Character.CharacterTabulation) {
    offset = trimLineWhitespaceStart(source, offset + 1, lineEnd);
  }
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
