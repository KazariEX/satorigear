import { Character } from "../constants/character.ts";
import { InlineKind, InlineRole } from "../constants/inline.ts";
import { type DelimiterConfig, DelimiterStack, emitResolvedTokens, type ResolvedDelimiterConfig, resolveDelimiterConfigs } from "../inline/delimiter.ts";
import {
  inlineTokenCount,
  inlineTokenData,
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
  breaks: boolean;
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

function hasDirectTail(tokens: InlineTokenStream, close: number): boolean {
  return inlineTokenKind(tokens, close) === InlineKind.LinkTail || inlineTokenData(tokens, close) !== 0;
}

function setBoundary(tokens: number[], index: number, kind: InlineKind, end: number): void {
  const field = index * InlineTokenField.Stride;
  tokens[field | InlineTokenField.Kind] = kind;
  tokens[field | InlineTokenField.End] = end;
}

function matchFootnote(
  source: string,
  tokens: number[],
  definitions: DefinitionLookup,
  open: number,
  close: number,
): number {
  if (hasDirectTail(tokens, close)) {
    return -1;
  }
  const label = footnoteLabelAt(source, inlineTokenEnd(tokens, open) - 1, source.length);
  if (!label || label.end !== inlineTokenEnd(tokens, close) || !definitions.hasDefinition(label.definitionKey)) {
    return -1;
  }
  const field = open * InlineTokenField.Stride;
  if (tokens[field | InlineTokenField.Kind] === InlineKind.ImageOpen) {
    tokens[field | InlineTokenField.Start]++;
  }
  setBoundary(tokens, open, InlineKind.FootnoteReference, label.end);
  return label.end;
}

function opensComponentLabel(tokens: InlineTokenStream, open: number): boolean {
  return open > 0 &&
    inlineTokenKind(tokens, open - 1) === InlineKind.InlineComponent &&
    inlineTokenEnd(tokens, open - 1) === inlineTokenStart(tokens, open);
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

function closeComponent(tokens: number[], open: number, close: number, claim: InlineKind): void {
  const at = inlineTokenStart(tokens, close);
  if (claim === InlineKind.InlineComponentOpen) {
    // Its name and label form one node. An empty label leaves the component a leaf.
    const openingEnd = inlineTokenEnd(tokens, open);
    tokens[open * InlineTokenField.Stride | InlineTokenField.Kind] = InlineKind.None;
    if (openingEnd >= at) {
      tokens[close * InlineTokenField.Stride | InlineTokenField.Kind] = InlineKind.None;
      return;
    }
    setBoundary(tokens, open - 1, claim, openingEnd);
  }
  setBoundary(tokens, close, claim + 1, at + 1);
}

function matchedReferenceEnd(
  source: string,
  tokens: InlineTokenStream,
  definitions: DefinitionLookup,
  open: number,
  close: number,
  lastVisibleOpener: number,
): number {
  if (!definitions.hasDefinitions()) {
    return -1;
  }
  const end = inlineTokenEnd(tokens, close);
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

// Physical mates remain stable when reference suffixes consume tokens or nested links become literal.
function pairBrackets(tokens: InlineTokenStream, start: number, end: number): number[] {
  const mates = new Array<number>(end);
  const openers: number[] = [];
  let consumedEnd = -1;
  for (let index = start; index < end; index++) {
    if (consumedEnd >= 0 && inlineTokenStart(tokens, index) < consumedEnd) {
      continue;
    }
    const kind = inlineTokenKind(tokens, index);
    if (kind === InlineKind.BracketOpen || kind === InlineKind.ImageOpen) {
      openers.push(index);
    }
    else if (kind === InlineKind.BracketClose || kind === InlineKind.LinkTail) {
      const open = openers.pop();
      if (open !== void 0) {
        mates[open] = index;
        mates[index] = open;
        if (kind === InlineKind.BracketClose && !opensComponentLabel(tokens, open)) {
          const tailEnd = inlineTokenData(tokens, index);
          if (tailEnd > 0) {
            consumedEnd = tailEnd;
          }
        }
      }
    }
  }
  return mates;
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
    const field = index * InlineTokenField.Stride;
    const kind = tokens[field | InlineTokenField.Kind] as InlineKind;
    if (consumedEnd >= 0 && tokens[field | InlineTokenField.Start] < consumedEnd) {
      // Physical link labels nest. Remember the furthest closer even when a
      // reference suffix consumes an opener before its physical closer is reached.
      if (options.component && kind === InlineKind.BracketOpen) {
        mates ??= pairBrackets(tokens, index, end);
        const close = mates[index];
        if (close !== void 0 && hasDirectTail(tokens, close)) {
          resourceLabelEnd = Math.max(resourceLabelEnd, close);
        }
      }
      tokens[field | InlineTokenField.Kind] = InlineKind.None;
      continue;
    }

    const delimiter = delimiters[kind];
    if (delimiter) {
      scopes ??= new DelimiterStack();
      scopes.add(source, tokens, index, delimiter);
      continue;
    }

    if (kind === InlineKind.BracketOpen || kind === InlineKind.ImageOpen) {
      if (
        options.component ||
        options.footnote && source.charCodeAt(tokens[field | InlineTokenField.End]) === Character.CircumflexAccent
      ) {
        mates ??= pairBrackets(tokens, index, end);
      }
      const close = mates?.[index];
      const component = options.component && kind === InlineKind.BracketOpen && close !== void 0;
      const insideLink = index < resourceLabelEnd;
      if (component && hasDirectTail(tokens, close)) {
        resourceLabelEnd = Math.max(resourceLabelEnd, close);
      }
      if (options.footnote && close !== void 0) {
        const footnoteEnd = matchFootnote(source, tokens, definitions, index, close);
        if (footnoteEnd >= 0) {
          consumedEnd = footnoteEnd;
          continue;
        }
      }
      if (component) {
        const opening = componentOpening(source, tokens, index, close, insideLink);
        if (opening !== InlineKind.None) {
          tokens[field | InlineTokenField.Kind] = opening;
          if (insideLink) {
            literalLabelEnd = Math.max(literalLabelEnd, close);
          }
          continue;
        }
      }
      if (index < literalLabelEnd && kind !== InlineKind.ImageOpen) {
        tokens[field | InlineTokenField.Kind] = InlineKind.None;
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
      closeComponent(tokens, open, index, claim);
    }
    else if (index < literalLabelEnd && claim !== InlineKind.ImageOpen) {
      continue;
    }
    else {
      const label = openers.pop();
      if (label === void 0) {
        continue;
      }
      const image = inlineTokenKind(tokens, label) === InlineKind.ImageOpen;
      if (!image && label < lastLinkOpener) {
        continue;
      }
      const tokenEnd = tokens[field | InlineTokenField.End];
      const directEnd = kind === InlineKind.LinkTail ? tokenEnd : tokens[field | InlineTokenField.Data];
      const direct = directEnd > 0;
      const closeEnd = direct
        ? directEnd
        : matchedReferenceEnd(source, tokens, definitions, label, index, lastVisibleOpener);
      if (closeEnd < 0) {
        continue;
      }
      open = label;
      const opening = (direct ? InlineKind.LinkOpen : InlineKind.ReferenceOpen) + (image ? 2 : 0);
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
          inlineTokenData(tokens, close) !== 0 ||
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
