import { Character } from "../../../constants/character.ts";
import { InlineKind } from "../../../constants/inline.ts";
import { hasInlineColonBoundary } from "../../../inline/boundary.ts";
import { appendInlineToken, inlineTokenText } from "../../../inline/tokens.ts";
import { isAsciiDigit, isAsciiLetter } from "../../utils.ts";
import type { SyntaxFeature } from "../../types.ts";

function isShortcodeCharacter(code: number): boolean {
  // Permits ASCII letters, digits, `_`, `+`, and `-` anywhere in the name.
  return (
    isAsciiLetter(code) ||
    isAsciiDigit(code) ||
    code === Character.PlusSign ||
    code === Character.HyphenMinus ||
    code === Character.LowLine
  );
}

export const feature: SyntaxFeature = {
  inline: {
    scans: [
      {
        marker: Character.Colon,
        scan(source, start, tokens) {
          if (!hasInlineColonBoundary(source, start)) {
            return -1;
          }
          let end = start + 1;
          let code = source.charCodeAt(end);
          while (isShortcodeCharacter(code)) {
            code = source.charCodeAt(++end);
          }
          if (end === start + 1 || code !== Character.Colon) {
            return -1;
          }
          end++;
          appendInlineToken(tokens, InlineKind.Emoji, start, end);
          return end;
        },
      },
    ],
    builds: [
      {
        kind: "leaf",
        token: InlineKind.Emoji,
        build(tokenIndex, position, context) {
          return {
            type: "emoji",
            value: inlineTokenText(context.view.text, context.tokens, tokenIndex),
            position,
          };
        },
      },
    ],
  },
};
