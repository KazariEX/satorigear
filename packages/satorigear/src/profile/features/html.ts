import { htmlBlockNames, htmlRawNames } from "micromark-util-html-tag-name";
import { isBlankLine } from "../../block/lines.ts";
import { Character } from "../../constants/character.ts";
import { InlineKind } from "../../constants/inline.ts";
import { findPatternEnd } from "../../inline/tokenizer.ts";
import { appendInlineToken, inlineTokenText } from "../../inline/tokens.ts";
import { isAsciiLetter } from "../utils.ts";
import type { SyntaxFeature } from "../types.ts";

type HtmlTerminator = RegExp | "blankLine";

const instructionEnd = /\?>/;
const commentEnd = /-->/;
const cdataEnd = /\]\]>/;
const declarationEnd = />/;
const htmlBlockTags = new Set(htmlBlockNames);
const htmlRawTerminators = new Map(htmlRawNames.map((tag) => [tag, new RegExp(`</${tag}>`, "i")]));
const htmlTagName = "[a-z][a-z0-9-]*";
const htmlAttributeName = "[a-z_:][\\w.:-]*";
const htmlUnquotedValue = `[^\\s"'=<>\`]+`;
const htmlAttributeValue = `(?:${htmlUnquotedValue}|'[^']*'|"[^"]*")`;
const htmlAttribute = `\\s+${htmlAttributeName}(?:\\s*=\\s*${htmlAttributeValue})?`;
const htmlTag = /^<\/?([a-z][a-z0-9-]*)(?=[ \t\n\r/>]|$)/i;
const htmlTagDelimiter = /[ \t>]/;
const completeHtmlTag = new RegExp(`^(?:<${htmlTagName}(?:${htmlAttribute})*\\s*/?>|</${htmlTagName}\\s*>)[ \\t]*$`, "i");
const htmlComment = /<!--(?:-?>|.*?-->)/sy;
// eslint-disable-next-line no-control-regex -- URI autolinks exclude ASCII controls.
const uriAutolink = /[A-Z][A-Z0-9+.\-]{1,31}:[^\x00-\x20\x7f<>]*/;
const emailLocal = /[\w!#$%&'*+\-/=?^`{|}~.]+/;
// At a dot or the closing angle, the boundary requires a final alphanumeric.
const domainLabel = /[A-Z0-9][A-Z0-9-]{0,62}\b/;
const autolink = new RegExp(`<(?:${uriAutolink.source}|${emailLocal.source}@${domainLabel.source}(?:\\.${domainLabel.source})*)>`, "iy");
const inlineHtml = /<[A-Za-z][A-Za-z0-9-]*(?:[ \t\n\r]+[A-Za-z_:][\w.:-]*(?:[ \t\n\r]*=[ \t\n\r]*(?:[^ \t\n\r"'=<>`]+|'[^']*'|"[^"]*"))?)*[ \t\n\r]*\/?>|<\/[A-Za-z][A-Za-z0-9-]*[ \t\n\r]*>|<\?[\s\S]*?\?>|<![A-Za-z][\s\S]*?>|<!\[CDATA\[[\s\S]*?\]\]>/y;

function htmlTerminator(body: string, allowCompleteTag: boolean): HtmlTerminator | undefined {
  switch (body.charCodeAt(1)) {
    case Character.QuestionMark: {
      return instructionEnd;
    }
    case Character.ExclamationMark: {
      if (body.startsWith("<!--")) {
        return commentEnd;
      }
      if (body.startsWith("<![CDATA[")) {
        return cdataEnd;
      }
      if (isAsciiLetter(body.charCodeAt(2))) {
        return declarationEnd;
      }
      break;
    }
  }
  const tag = htmlTag.exec(body)?.[1].toLowerCase();
  const rawEnd = tag && htmlRawTerminators.get(tag);
  if (
    rawEnd && body[1] !== "/" && (
      body.length === tag.length + 1 || htmlTagDelimiter.test(body[tag.length + 1])
    )
  ) {
    return rawEnd;
  }
  if (tag && htmlBlockTags.has(tag) || allowCompleteTag && completeHtmlTag.test(body)) {
    return "blankLine";
  }
}

export const feature: SyntaxFeature = {
  block: {
    starts: [
      {
        codes: [
          Character.LessThanSign,
        ],
        interrupt(source, lines, index, contentOffset) {
          return htmlTerminator(source.slice(contentOffset, lines.end(index)), false) !== void 0;
        },
        start(source, lines, tokens, start, contentOffset) {
          let body = source.slice(contentOffset, lines.end(start));
          const terminator = htmlTerminator(body, true);
          if (!terminator) {
            return;
          }
          let end = start + 1;
          let unterminated = false;
          if (terminator !== "blankLine") {
            while (!terminator.test(body)) {
              if (end === lines.length) {
                unterminated = true;
                break;
              }
              body = source.slice(lines.start(end), lines.end(end));
              end++;
            }
          }
          else {
            while (end < lines.length && !isBlankLine(source, lines, end)) {
              end++;
            }
          }
          const value = lines.text(source, start, end, unterminated);
          const last = end - 1;
          return {
            node: {
              type: "html",
              value,
              position: void 0,
            },
            nextLine: end,
            start: lines.start(start),
            end: value.endsWith("\n") ? lines.next(last) : lines.end(last),
          };
        },
      },
    ],
  },
  inline: {
    scans: [
      {
        marker: Character.LessThanSign,
        scan(source, start, tokens) {
          if (source.startsWith("<!--", start)) {
            const end = findPatternEnd(source, start, htmlComment);
            if (end < 0) {
              return start + 1;
            }
            appendInlineToken(tokens, InlineKind.InlineHtml, start, end);
            return end;
          }
          let end = findPatternEnd(source, start, autolink);
          let kind = InlineKind.Autolink;
          if (end < 0) {
            end = findPatternEnd(source, start, inlineHtml);
            kind = InlineKind.InlineHtml;
          }
          if (end < 0) {
            return start + 1;
          }
          appendInlineToken(tokens, kind, start, end);
          return end;
        },
      },
    ],
    builds: [
      {
        kind: "leaf",
        token: InlineKind.InlineHtml,
        build(tokenIndex, position, context) {
          const text = inlineTokenText(context.view.text, context.tokens, tokenIndex);
          return {
            type: "html",
            value: text,
            position,
          };
        },
      },
    ],
  },
};
