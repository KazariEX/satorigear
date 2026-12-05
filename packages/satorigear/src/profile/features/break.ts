import { trimLineWhitespaceEnd } from "../../block/lines.ts";
import { Character } from "../../constants/character.ts";
import { InlineKind } from "../../constants/inline.ts";
import { findLineEndingEnd } from "../../inline/tokenizer.ts";
import { appendInlineToken } from "../../inline/tokens.ts";
import type { BlockLines } from "../../block/lines.ts";
import type { BlockFeature } from "../../block/profile.ts";
import type { InlineFeature } from "../../inline/profile.ts";
import type { SyntaxFeature } from "../types.ts";

export function isThematicBreak(
  source: string,
  lines: BlockLines,
  index: number,
  contentOffset: number,
): boolean {
  const marker = source.charCodeAt(contentOffset);
  if (
    marker !== Character.Asterisk &&
    marker !== Character.HyphenMinus &&
    marker !== Character.LowLine
  ) {
    return false;
  }
  // The opening marker counts; start after it.
  let count = 1;
  for (let offset = contentOffset + 1, end = lines.end(index); offset < end; offset++) {
    const code = source.charCodeAt(offset);
    if (code === marker) {
      count++;
    }
    else if (code !== Character.Space && code !== Character.CharacterTabulation) {
      return false;
    }
  }
  return count >= 3;
}

function scanHardBreak(source: string, start: number, tokens: number[]): number {
  let from = start;
  let before = source.charCodeAt(from - 1);
  while (before === Character.Space) {
    from--;
    before = source.charCodeAt(from - 1);
  }
  // Two trailing spaces already form an explicit break that starts after any tab.
  if (before === Character.CharacterTabulation && start - from < 2) {
    from = trimLineWhitespaceEnd(source, 0, from - 1);
  }
  const end = findLineEndingEnd(source, start);
  appendInlineToken(tokens, InlineKind.HardBreak, from, end);
  return end;
}

function scanLineEnding(source: string, start: number, tokens: number[]): number {
  const next = findLineEndingEnd(source, start);
  if (source.charCodeAt(start - 1) === Character.Space && source.charCodeAt(start - 2) === Character.Space) {
    let spaces = start - 2;
    while (source.charCodeAt(spaces - 1) === Character.Space) {
      spaces--;
    }
    appendInlineToken(tokens, InlineKind.HardBreak, spaces, next);
  }
  else {
    appendInlineToken(tokens, InlineKind.Newline, start, next);
  }
  return next;
}

const blockStarts: BlockFeature["starts"] = [
  {
    codes: [
      Character.Asterisk,
      Character.HyphenMinus,
      Character.LowLine,
    ],
    interrupt(source, lines, index, contentOffset) {
      return isThematicBreak(source, lines, index, contentOffset);
    },
    start(source, lines, tokens, start, contentOffset) {
      if (!isThematicBreak(source, lines, start, contentOffset)) {
        return;
      }
      return {
        node: {
          type: "thematicBreak",
          position: void 0,
        },
        nextLine: start + 1,
        start: contentOffset,
        end: lines.end(start),
      };
    },
  },
];

const inlineBuilds: InlineFeature["builds"] = [
  {
    kind: "leaf",
    token: InlineKind.HardBreak,
    build(tokenIndex, position) {
      // Exclude consumed indentation from the end position.
      position.end.offset -= position.end.column - 1;
      position.end.column = 1;
      return {
        type: "break",
        position,
      };
    },
  },
];

export const feature = (soft?: boolean): SyntaxFeature => ({
  block: {
    starts: blockStarts,
  },
  inline: {
    scans: [
      { marker: Character.LineFeed, scan: soft ? scanHardBreak : scanLineEnding },
      { marker: Character.CarriageReturn, scan: soft ? scanHardBreak : scanLineEnding },
    ],
    builds: inlineBuilds,
  },
});
