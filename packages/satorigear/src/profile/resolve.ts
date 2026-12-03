import { Character } from "../constants/character.ts";
import { InlineKind, InlineRole } from "../constants/inline.ts";
import { type DelimiterConfig, DelimiterStack, emitResolvedTokens, type ResolvedDelimiterConfig, resolveDelimiterConfigs } from "../inline/delimiter.ts";
import {
  inlineTokenCount,
  inlineTokenEnd,
  InlineTokenField,
  inlineTokenKind,
  inlineTokenStart,
  type InlineTokenStream,
} from "../inline/tokens.ts";
import { emptyArray } from "../primitives.ts";
import { attributesEnd } from "./features/attributes/shared.ts";
import { footnoteLabelAt } from "./features/footnote.ts";
import { referenceIdentifier } from "./utils.ts";
import type { DefinitionLookup } from "../block/tokens.ts";

export interface InlineResolverOptions {
  cjk: boolean;
  component: boolean;
  footnote: boolean;
}

export type InlineResolver = (
  source: string,
  tokens: InlineTokenStream,
  definitions: DefinitionLookup,
  consume?: boolean,
) => InlineTokenStream;

// Probes start at the "[" of "][". A label body cannot consume both adjacent
// brackets, even if the first is escaped, so later probes never rescan a suffix.
const referenceTail = /\[(?:[^[\]\\]|\\[\s\S])*\]/y;

function opensComponentLabel(tokens: InlineTokenStream, open: number): boolean {
  return open > 0 &&
    inlineTokenKind(tokens, open - 1) === InlineKind.InlineComponent &&
    inlineTokenEnd(tokens, open - 1) === inlineTokenStart(tokens, open);
}

// Physical mates remain stable when reference suffixes consume tokens or nested links become literal.
function pairBrackets(tokens: InlineTokenStream, start: number, end: number): number[] {
  const mates = new Array<number>(end);
  const openers: number[] = [];
  for (let index = start; index < end; index++) {
    const kind = inlineTokenKind(tokens, index);
    if (kind === InlineKind.BracketOpen || kind === InlineKind.ImageOpen) {
      openers.push(index);
    }
    else if (kind === InlineKind.BracketClose || kind === InlineKind.LinkTail) {
      const open = openers.pop();
      if (open !== void 0) {
        mates[open] = index;
        mates[index] = open;
      }
    }
  }
  return mates;
}

function componentOpening(
  source: string,
  tokens: InlineTokenStream,
  open: number,
  close: number,
  insideLink: boolean,
): InlineKind {
  if (opensComponentLabel(tokens, open)) {
    return InlineKind.InlineComponentOpen;
  }
  const suffix = inlineTokenStart(tokens, close) + 1;
  const trailing = source.charCodeAt(suffix);
  if (trailing === Character.LeftParenthesis || trailing === Character.LeftSquareBracket) {
    return InlineKind.None;
  }
  // A link label keeps attributed spans. Bare brackets follow ordinary link resolution.
  if (insideLink && (trailing !== Character.LeftCurlyBracket || attributesEnd(source, suffix) === void 0)) {
    return InlineKind.None;
  }
  return InlineKind.InlineSpanOpen;
}

function matchedLinkEnd(
  source: string,
  tokens: InlineTokenStream,
  definitions: DefinitionLookup,
  open: number,
  close: number,
  lastVisibleOpener: number,
): number {
  const end = inlineTokenEnd(tokens, close);
  if (inlineTokenKind(tokens, close) === InlineKind.LinkTail) {
    return end;
  }
  if (!definitions.hasDefinitions()) {
    return -1;
  }
  referenceTail.lastIndex = end;
  let suffixEnd = referenceTail.test(source) ? referenceTail.lastIndex : -1;
  let identifier = suffixEnd > end + 2 ? referenceIdentifier(source.slice(end + 1, suffixEnd - 1)) : "";
  if (!identifier) {
    if (suffixEnd !== end + 2) {
      if (lastVisibleOpener > open) {
        return -1;
      }
      suffixEnd = end;
    }
    identifier = referenceIdentifier(
      source.slice(inlineTokenEnd(tokens, open), inlineTokenStart(tokens, close)),
    );
  }
  return definitions.hasDefinition(identifier) ? suffixEnd : -1;
}

function setBoundary(tokens: number[], index: number, kind: InlineKind, end: number): void {
  const field = index * InlineTokenField.Stride;
  tokens[field | InlineTokenField.Kind] = kind;
  tokens[field | InlineTokenField.End] = end;
}

function resolvePairs(
  source: string,
  tokens: number[],
  definitions: DefinitionLookup,
  options: InlineResolverOptions,
  delimiters: readonly ResolvedDelimiterConfig[],
  start: number,
): InlineTokenStream {
  // This suffix is owned by resolution. The lexer stream retained for edits stays reusable.
  const end = inlineTokenCount(tokens);
  const openers: number[] = [];
  let scopes: DelimiterStack | undefined;
  let mates: number[] | undefined;
  let lastVisibleOpener = -1;
  let lastLinkOpener = -1;
  let literalLabelEnd = -1;
  let resourceLabelEnd = -1;
  let consumedEnd = -1;

  for (let index = start; index < end; index++) {
    const kind = inlineTokenKind(tokens, index);
    const opener = kind === InlineKind.BracketOpen || kind === InlineKind.ImageOpen;
    if (
      opener && (
        options.component ||
        options.footnote && source.charCodeAt(inlineTokenEnd(tokens, index)) === Character.CircumflexAccent
      )
    ) {
      mates ??= pairBrackets(tokens, index, end);
    }
    const close = opener ? mates?.[index] : void 0;
    const component = options.component && kind === InlineKind.BracketOpen && close !== void 0;
    // Physical link labels nest. Remember the furthest closer, including when a
    // reference suffix consumes an opener before its physical closer is reached.
    const insideLink = index < resourceLabelEnd;
    if (component && inlineTokenKind(tokens, close) === InlineKind.LinkTail) {
      resourceLabelEnd = Math.max(resourceLabelEnd, close);
    }
    if (consumedEnd >= 0 && inlineTokenStart(tokens, index) < consumedEnd) {
      tokens[index * InlineTokenField.Stride | InlineTokenField.Kind] = InlineKind.None;
      continue;
    }
    const delimiter = delimiters[kind];
    if (delimiter) {
      scopes ??= new DelimiterStack();
      scopes.add(source, tokens, index, delimiter);
      continue;
    }
    if (opener) {
      if (options.footnote && close !== void 0 && inlineTokenKind(tokens, close) === InlineKind.BracketClose) {
        const label = footnoteLabelAt(source, inlineTokenEnd(tokens, index) - 1, source.length);
        if (label && label.end === inlineTokenEnd(tokens, close) && definitions.hasDefinition(label.definitionKey)) {
          consumedEnd = label.end;
          setBoundary(tokens, index, InlineKind.FootnoteReference, consumedEnd);
          if (kind === InlineKind.ImageOpen) {
            tokens[index * InlineTokenField.Stride | InlineTokenField.Start]++;
          }
          continue;
        }
      }
      if (component) {
        const opening = componentOpening(source, tokens, index, close, insideLink);
        if (opening !== InlineKind.None) {
          tokens[index * InlineTokenField.Stride | InlineTokenField.Kind] = opening;
          if (insideLink) {
            literalLabelEnd = Math.max(literalLabelEnd, close);
          }
          continue;
        }
      }
      if (index < literalLabelEnd && kind !== InlineKind.ImageOpen) {
        tokens[index * InlineTokenField.Stride | InlineTokenField.Kind] = InlineKind.None;
        if (close !== void 0) {
          tokens[close * InlineTokenField.Stride | InlineTokenField.Kind] = InlineKind.None;
        }
        continue;
      }
      openers.push(index);
      lastVisibleOpener = index;
      continue;
    }
    if (kind !== InlineKind.BracketClose && kind !== InlineKind.LinkTail) {
      continue;
    }

    const mate = mates?.[index];
    const claim = mate === void 0 ? void 0 : inlineTokenKind(tokens, mate);
    let open: number;
    if (claim === InlineKind.InlineComponentOpen || claim === InlineKind.InlineSpanOpen) {
      open = mate!;
      const at = inlineTokenStart(tokens, index);
      const openingEnd = inlineTokenEnd(tokens, open);
      if (claim === InlineKind.InlineComponentOpen) {
        // Its name and label form one node. An empty label leaves the component a leaf.
        tokens[open * InlineTokenField.Stride | InlineTokenField.Kind] = InlineKind.None;
        if (openingEnd >= at) {
          tokens[index * InlineTokenField.Stride | InlineTokenField.Kind] = InlineKind.None;
        }
        else {
          setBoundary(tokens, open - 1, claim, openingEnd);
          setBoundary(tokens, index, claim + 1, at + 1);
        }
      }
      else {
        setBoundary(tokens, index, claim + 1, at + 1);
      }
    }
    else {
      if (index < literalLabelEnd && mate !== void 0 && inlineTokenKind(tokens, mate) !== InlineKind.ImageOpen) {
        continue;
      }
      const label = openers.pop();
      if (label === void 0) {
        continue;
      }
      const image = inlineTokenKind(tokens, label) === InlineKind.ImageOpen;
      if (!image && label < lastLinkOpener) {
        continue;
      }
      const closeEnd = matchedLinkEnd(source, tokens, definitions, label, index, lastVisibleOpener);
      if (closeEnd < 0) {
        continue;
      }
      open = label;
      const opening = (kind === InlineKind.LinkTail ? InlineKind.LinkOpen : InlineKind.ReferenceOpen) + (image ? 2 : 0);
      const tokenEnd = inlineTokenEnd(tokens, index);
      tokens[open * InlineTokenField.Stride | InlineTokenField.Kind] = opening;
      setBoundary(tokens, index, opening + 1, closeEnd);
      if (!image) {
        lastLinkOpener = open;
      }
      if (closeEnd > tokenEnd) {
        consumedEnd = closeEnd;
      }
    }
    scopes?.close(tokens, open);
  }
  return scopes?.finish(tokens) ?? emitResolvedTokens(tokens);
}

export function createInlineResolver(
  options: InlineResolverOptions,
  delimiterConfigs: DelimiterConfig[],
): InlineResolver {
  const delimiters = resolveDelimiterConfigs(delimiterConfigs, options.cjk);
  return (source, tokens, definitions, consume) => {
    let start = 0;
    let resolved = consume ? tokens as number[] : void 0;
    let literalBrackets = 0;
    const end = inlineTokenCount(tokens);
    while (start < end) {
      const kind = inlineTokenKind(tokens, start);
      if (kind >= InlineRole.Text) {
        start++;
        continue;
      }
      if (kind !== InlineKind.BracketOpen && kind !== InlineKind.ImageOpen) {
        break;
      }
      if (kind === InlineKind.BracketOpen && options.component && opensComponentLabel(tokens, start)) {
        break;
      }
      let close = start + 1;
      while (close < end) {
        const inner = inlineTokenKind(tokens, close);
        if (inner < InlineRole.Text || inner === InlineKind.LinkTail) {
          break;
        }
        close++;
      }
      const closing = close === end ? InlineKind.None : inlineTokenKind(tokens, close);
      const resource = closing === InlineKind.LinkTail;
      if (
        closing !== InlineKind.None && !resource && (
          closing !== InlineKind.BracketClose ||
          options.component ||
          options.footnote && source.charCodeAt(inlineTokenEnd(tokens, start)) === Character.CircumflexAccent ||
          definitions.hasDefinitions()
        )
      ) {
        break;
      }
      if (!resource) {
        // Keep the brackets as literal text. The inline tokens between them are already resolved.
        literalBrackets += close < end ? 2 : 1;
        start = close < end ? close + 1 : end;
        continue;
      }
      // A flat resource changes only its two boundaries, preserving every token index.
      resolved ??= tokens.slice();
      const opening = kind === InlineKind.ImageOpen ? InlineKind.ImageLinkOpen : InlineKind.LinkOpen;
      resolved[start * InlineTokenField.Stride | InlineTokenField.Kind] = opening;
      resolved[close * InlineTokenField.Stride | InlineTokenField.Kind] = opening + 1;
      start = close + 1;
    }
    if (start === end) {
      const settled = resolved ?? tokens;
      switch (literalBrackets) {
        case 0: return settled;
        case end: return emptyArray;
        default: return emitResolvedTokens(settled);
      }
    }
    return resolvePairs(source, resolved ?? tokens.slice(), definitions, options, delimiters, start);
  };
}
