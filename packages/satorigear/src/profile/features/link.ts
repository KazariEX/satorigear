import type { PhrasingContent } from "mdast";
import { Character } from "../../constants/character.ts";
import { InlineKind } from "../../constants/inline.ts";
import { decodeEntities, decodeString } from "../../inline/decode.ts";
import { findPatternEnd } from "../../inline/tokenizer.ts";
import {
  appendInlineToken,
  inlineTokenData,
  inlineTokenEnd,
  inlineTokenStart,
  inlineTokenText,
} from "../../inline/tokens.ts";
import { isSpaceTabOrLineEnding, normalizeIdentifier } from "../utils.ts";
import type { InlinePairBuilder } from "../../fragment/inline.ts";
import type { SyntaxFeature } from "../types.ts";

function skipWhitespace(source: string, start: number, end = source.length): number {
  while (start < end) {
    const code = source.charCodeAt(start);
    if (!isSpaceTabOrLineEnding(code)) {
      break;
    }
    start++;
  }
  return start;
}

function linkDestinationEnd(source: string, start: number, end: number): number {
  if (source.charCodeAt(start) === Character.LessThanSign) {
    end = start + 1;
    while (end < source.length) {
      const code = source.charCodeAt(end);
      if (code === Character.GreaterThanSign) {
        return end + 1;
      }
      if (
        code === Character.LineFeed ||
        code === Character.CarriageReturn ||
        code === Character.LessThanSign
      ) {
        return -1;
      }
      end += code === Character.ReverseSolidus && end + 1 < source.length ? 2 : 1;
    }
    return -1;
  }

  let depth = 0;
  while (end < source.length) {
    const code = source.charCodeAt(end);
    if (code === Character.ReverseSolidus) {
      if (end + 1 >= source.length) {
        break;
      }
      end++;
    }
    else if (code === Character.LeftParenthesis) {
      if (depth === 32) {
        return -1;
      }
      depth++;
    }
    else if (code === Character.RightParenthesis) {
      if (depth === 0) {
        break;
      }
      depth--;
    }
    else if (isSpaceTabOrLineEnding(code)) {
      break;
    }
    end++;
  }
  return end > start && depth === 0 ? end : -1;
}

const titleLineEnding = /[\r\n]/;
const titleIndent = /(?<=[\r\n])[ \t]+/g;
const titleTail = /(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\((?:[^()\\]|\\.)*\))[ \t\r\n]*/sy;
const destinationBoundary = /.*?[<\\()\t\n\r ]/sy;

export function decodeLinkTitle(source: string): string {
  return decodeString(titleLineEnding.test(source) ? source.replace(titleIndent, "") : source);
}

function resourceTail(source: string, destinationEnd: number): number {
  const start = skipWhitespace(source, destinationEnd);
  const marker = source.charCodeAt(start);
  if (marker === Character.RightParenthesis) {
    return start;
  }
  if (start === destinationEnd) {
    return -1;
  }
  const tail = findPatternEnd(source, start, titleTail);
  return source.charCodeAt(tail) === Character.RightParenthesis ? tail : -1;
}

function scanLinkTail(source: string, start: number, tokens: number[]): number {
  if (source.charCodeAt(start + 1) !== Character.LeftParenthesis) {
    return -1;
  }
  const contentStart = start + 2;
  // Stop at the first delimiter, including CR, LF or the opening parenthesis of a later probe.
  destinationBoundary.lastIndex = contentStart;
  if (!destinationBoundary.test(source)) {
    return -1;
  }
  const prefixEnd = destinationBoundary.lastIndex - 1;
  if (source.charCodeAt(prefixEnd) === Character.RightParenthesis) {
    const end = prefixEnd + 1;
    appendInlineToken(tokens, InlineKind.LinkTail, start, end);
    return end;
  }
  let offset = skipWhitespace(source, contentStart);
  if (source.charCodeAt(offset) !== Character.RightParenthesis) {
    const destinationEnd = linkDestinationEnd(source, offset, Math.max(offset, prefixEnd));
    if (destinationEnd < 0) {
      return -1;
    }
    offset = resourceTail(source, destinationEnd);
    if (offset < 0) {
      return -1;
    }
  }
  const end = start + 1;
  // Defer general tails via BracketClose (data = closeEnd) so line endings and inline syntax stay intact unless paired.
  appendInlineToken(tokens, InlineKind.BracketClose, start, end, offset + 1);
  return end;
}

function phrasingText(children: readonly PhrasingContent[]): string {
  let result = "";
  for (const child of children) {
    if (child.type === "text" || child.type === "inlineCode" || child.type === "html") {
      result += child.value;
    }
    else if (child.type === "break") {
      result += "\n";
    }
    else if ("children" in child) {
      result += phrasingText(child.children);
    }
    else if (child.type === "image" || child.type === "imageReference") {
      result += child.alt ?? "";
    }
  }
  return result;
}

function createBuildMedia(media: "image" | "link", resourceKind: "direct" | "reference"): InlinePairBuilder {
  const isImage = media === "image";
  const isReference = resourceKind === "reference";

  return isReference
    ? (openToken, closeToken, position, children, context) => {
      const syntaxStart = inlineTokenStart(context.tokens, openToken);
      const closeStart = inlineTokenStart(context.tokens, closeToken);
      const closeEnd = inlineTokenEnd(context.tokens, closeToken);
      // A reference closer spans `]`, `][]`, or `][label]`.
      const closeLength = closeEnd - closeStart;
      const full = closeLength > 3;
      const source = context.view.text;
      const labelSource = full
        ? source.slice(closeStart + 2, closeEnd - 1)
        : source.slice(syntaxStart + (isImage ? 2 : 1), closeStart);
      const identifier = normalizeIdentifier(labelSource);
      const label = decodeString(labelSource);
      const referenceType = full ? "full" : closeLength === 3 ? "collapsed" : "shortcut";
      return isImage
        ? {
          type: "imageReference",
          alt: phrasingText(children),
          identifier,
          label,
          referenceType,
          position,
        }
        : {
          type: "linkReference",
          identifier,
          label,
          referenceType,
          children,
          position,
        };
    }
    : (openToken, closeToken, position, children, context) => {
      const source = context.view.text;
      const end = inlineTokenEnd(context.tokens, closeToken) - 1;
      let start = inlineTokenStart(context.tokens, closeToken) + 2;
      let destinationEnd = end;
      let title: string | null = null;

      // Plain single-line tails keep data=0; deferred general tails store closeEnd.
      const general = inlineTokenData(context.tokens, closeToken) !== 0;
      if (general) {
        start = skipWhitespace(source, start, end);
        const resourceEnd = start < end ? linkDestinationEnd(source, start, start) : start;
        destinationEnd = resourceEnd;
        if (source.charCodeAt(start) === Character.LessThanSign) {
          start++;
          destinationEnd--;
        }
        const titleStart = skipWhitespace(source, resourceEnd, end);
        if (titleStart < end) {
          let titleEnd = end;
          while (isSpaceTabOrLineEnding(source.charCodeAt(titleEnd - 1))) {
            titleEnd--;
          }
          title = decodeLinkTitle(source.slice(titleStart + 1, titleEnd - 1));
        }
      }
      // The ordinary destination pattern already excludes backslashes.
      const destination = source.slice(start, destinationEnd);
      const url = general ? decodeString(destination) : decodeEntities(destination);

      return isImage
        ? {
          type: "image",
          alt: phrasingText(children),
          url,
          title,
          position,
        }
        : {
          type: "link",
          url,
          title,
          children,
          position,
        };
    };
}

const buildInlineImage = createBuildMedia("image", "direct");
const buildInlineReferenceImage = createBuildMedia("image", "reference");
const buildInlineLink = createBuildMedia("link", "direct");
const buildInlineReferenceLink = createBuildMedia("link", "reference");

export const feature: SyntaxFeature = {
  inline: {
    scans: [
      {
        marker: Character.ExclamationMark,
        scan(source, start, tokens) {
          if (source.charCodeAt(start + 1) !== Character.LeftSquareBracket) {
            return start + 1;
          }
          const end = start + 2;
          appendInlineToken(tokens, InlineKind.ImageOpen, start, end);
          return end;
        },
      },
      {
        marker: Character.LeftSquareBracket,
        scan(source, start, tokens) {
          const end = start + 1;
          appendInlineToken(tokens, InlineKind.BracketOpen, start, end);
          return end;
        },
      },
      {
        marker: Character.RightSquareBracket,
        scan(source, start, tokens) {
          const end = scanLinkTail(source, start, tokens);
          if (end >= 0) {
            return end;
          }
          appendInlineToken(tokens, InlineKind.BracketClose, start, start + 1);
          return start + 1;
        },
      },
    ],
    builds: [
      {
        kind: "pair",
        token: InlineKind.LinkOpen,
        build: buildInlineLink,
      },
      {
        kind: "pair",
        token: InlineKind.ImageLinkOpen,
        build: buildInlineImage,
      },
      {
        kind: "pair",
        token: InlineKind.ReferenceOpen,
        build: buildInlineReferenceLink,
      },
      {
        kind: "pair",
        token: InlineKind.ImageReferenceOpen,
        build: buildInlineReferenceImage,
      },
      {
        kind: "leaf",
        token: InlineKind.Autolink,
        build(tokenIndex, position, context) {
          const label = inlineTokenText(context.view.text, context.tokens, tokenIndex, 1);
          return {
            type: "link",
            url: label.includes(":") ? label : `mailto:${label}`,
            title: null,
            children: [
              {
                type: "text",
                value: label,
                position: {
                  start: {
                    line: position.start.line,
                    column: position.start.column + 1,
                    offset: position.start.offset + 1,
                  },
                  end: {
                    line: position.end.line,
                    column: position.end.column - 1,
                    offset: position.end.offset - 1,
                  },
                },
              },
            ],
            position,
          };
        },
      },
      {
        kind: "text",
        token: InlineKind.LinkTail,
        build: (tokenIndex, context) => decodeEntities(
          inlineTokenText(context.view.text, context.tokens, tokenIndex),
        ),
      },
    ],
  },
};
