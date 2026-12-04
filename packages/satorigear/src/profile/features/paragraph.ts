import type { Paragraph } from "mdast";
import { tabWidthAt } from "../../block/lines.ts";
import { BlockKind, paddedLineFeed } from "../../constants/block.ts";
import { Character } from "../../constants/character.ts";
import { buildInlineFragment } from "../../fragment/inline.ts";
import { setextMarkerAt } from "./heading.ts";
import type { SyntaxFeature } from "../types.ts";

export const feature: SyntaxFeature = {
  block: {
    fallbacks: [
      (source, lines, tokens, start, contentOffset, context) => {
        // Earlier fallbacks rejected this nonblank line, so it begins the paragraph.
        const openToken = tokens.openInlineFrame();
        let kind = BlockKind.ParagraphOpen;
        let underlineEnd: number | undefined;
        // Keep one chunk across contiguous lines; split only where source has a gap.
        let chunkOffset = contentOffset;
        let chunkEnd = lines.end(start);
        let hasPaddedLineFeed = false;
        let index = start + 1;
        while (index < lines.length) {
          const lineStart = lines.start(index);
          const lineEnd = lines.end(index);
          const prefixColumns = lines.prefixColumns(index);
          let spaceEnd = lineStart;
          let first = source.charCodeAt(spaceEnd);
          while (spaceEnd < lineEnd && first === Character.Space) {
            first = source.charCodeAt(++spaceEnd);
          }
          let contentStart = spaceEnd;
          let columns = prefixColumns + spaceEnd - lineStart;
          if (spaceEnd < lineEnd && first === Character.CharacterTabulation) {
            while (contentStart < lineEnd) {
              const code = source.charCodeAt(contentStart);
              if (code === Character.Space) {
                columns++;
              }
              else if (code === Character.CharacterTabulation) {
                columns += tabWidthAt(source, contentStart);
              }
              else {
                first = code;
                break;
              }
              contentStart++;
            }
          }
          if (contentStart === lineEnd) {
            break;
          }
          if (!lines.lazy(index) && columns <= 3) {
            const setext = setextMarkerAt(source, first, contentStart, lineEnd);
            if (setext) {
              kind = setext === Character.EqualsSign ? BlockKind.Heading1Open : BlockKind.Heading2Open;
              underlineEnd = lineEnd;
              index++;
              break;
            }
            if (context.startsInterruptingBlock(source, lines, index, contentStart)) {
              break;
            }
          }
          const chunkStart = contentStart > spaceEnd
            ? contentStart
            : Math.min(spaceEnd, lineStart + Math.max(0, 3 - prefixColumns));
          const previousEnd = lines.next(index - 1);
          if (!hasPaddedLineFeed) {
            let padded = chunkStart < spaceEnd;
            if (!padded) {
              const previous = source.charCodeAt(chunkEnd - 1);
              padded = previous === Character.Space || previous === Character.CharacterTabulation;
            }
            if (padded && source.charCodeAt(chunkEnd) === Character.LineFeed) {
              hasPaddedLineFeed = true;
            }
          }
          if (chunkStart !== previousEnd) {
            tokens.push(BlockKind.InlineChunk, chunkOffset, previousEnd);
            chunkOffset = chunkStart;
          }
          chunkEnd = lineEnd;
          index++;
        }
        tokens.closeInlineFrame(openToken, kind, contentOffset, underlineEnd ?? chunkEnd, chunkOffset, chunkEnd);
        if (hasPaddedLineFeed) {
          tokens.setValue(openToken, paddedLineFeed);
        }
        return index;
      },
    ],
    builds: [
      {
        token: BlockKind.ParagraphOpen,
        build(tokenStart, context) {
          const tokens = context.structure.tokens;
          const start = context.locator.locationAt(tokens.start(tokenStart));
          const inline = buildInlineFragment(tokenStart, context);
          const result: Paragraph = {
            type: "paragraph",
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
  },
};
