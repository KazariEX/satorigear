import { Character } from "../../constants/character.ts";
import { InlineKind } from "../../constants/inline.ts";
import { characterReferenceEnd, decodeReference } from "../../inline/decode.ts";
import { appendInlineToken, inlineTokenEnd, inlineTokenStart, inlineTokenText } from "../../inline/tokens.ts";
import { isAsciiPunctuation } from "../utils.ts";
import type { SyntaxFeature } from "../types.ts";

export const feature: SyntaxFeature = {
  inline: {
    scans: [
      {
        marker: Character.Ampersand,
        scan(source, start, tokens) {
          const matchEnd = characterReferenceEnd(source, start);
          if (matchEnd < 0) {
            return start + 1;
          }
          appendInlineToken(tokens, InlineKind.Entity, start, matchEnd);
          return matchEnd;
        },
      },
      {
        marker: Character.ReverseSolidus,
        scan(source, start, tokens) {
          const next = source.charCodeAt(start + 1);
          if (next === Character.LineFeed || next === Character.CarriageReturn) {
            // The break absorbs its line ending, so projection spans one token.
            let offset = start + 2;
            if (next === Character.CarriageReturn && source.charCodeAt(offset) === Character.LineFeed) {
              offset++;
            }
            const lineStart = offset;
            while (source.charCodeAt(offset) === Character.Space) {
              offset++;
            }
            appendInlineToken(tokens, InlineKind.HardBreak, start, offset, lineStart);
            return offset;
          }
          if (isAsciiPunctuation(next)) {
            const end = start + 2;
            appendInlineToken(tokens, InlineKind.Escape, start, end);
            return end;
          }
          return start + (
            next === Character.Space || next === Character.CharacterTabulation
              ? 2
              : 1
          );
        },
      },
    ],
    builds: [
      {
        kind: "text",
        token: InlineKind.LiteralText,
        build(tokenIndex, context) {
          return inlineTokenText(context.view.text, context.tokens, tokenIndex);
        },
      },
      {
        kind: "text",
        token: InlineKind.Escape,
        build(tokenIndex, context) {
          return inlineTokenText(context.view.text, context.tokens, tokenIndex, 1, 0);
        },
      },
      {
        kind: "text",
        token: InlineKind.Entity,
        build(tokenIndex, context) {
          const source = context.view.text;
          const start = inlineTokenStart(context.tokens, tokenIndex);
          const end = inlineTokenEnd(context.tokens, tokenIndex);
          return decodeReference(source, start, end) ?? source.slice(start, end);
        },
      },
    ],
  },
};
