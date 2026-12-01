import { Character } from "../constants/character.ts";
import { isAsciiPunctuation, isAsciiWhitespace } from "../profile/utils.ts";

export const enum BoundaryFlag {
  None = 0,
  Whitespace = 1,
  Punctuation = 2,
  Symbol = 4,
  CJK = 8,
  IdeoVs = 16,
}

const punctuation = /\p{P}/uy;
const symbol = /\p{S}/uy;
// Derived from `markdown-cjk-friendly` (Unicode 18 EAW W/F/H sans Emoji_Presentation + Script=Hangul).
const characters = [
  String.raw`\u1100-\u11FF\u20A9\u2329\u232A\u2630-\u2637\u268A-\u268F\u2E80-\u2E99\u2E9B-\u2EF3\u2F00-\u2FD5`,
  String.raw`\u2FF0-\u303E\u3041-\u3096\u309B-\u30FF\u3105-\u312F\u3131-\u318E\u3190-\u31E5\u31EF-\u321E`,
  String.raw`\u3220-\u3247\u3250-\uA48C\uA490-\uA4C6\uA960-\uA97C\uAC00-\uD7A3\uD7B0-\uD7C6\uD7CB-\uD7FB`,
  String.raw`\uF900-\uFAFF\uFE10-\uFE19\uFE30-\uFE52\uFE54-\uFE66\uFE68-\uFE6B\uFF01-\uFFBE\uFFC2-\uFFC7`,
  String.raw`\uFFCA-\uFFCF\uFFD2-\uFFD7\uFFDA-\uFFDC\uFFE0-\uFFE6\uFFE8-\uFFEE`,
  String.raw`\u{16FE0}-\u{16FE4}\u{16FF0}-\u{16FF6}\u{17000}-\u{18CDA}\u{18CFF}-\u{18D20}\u{18D80}-\u{18DF2}`,
  String.raw`\u{18E00}-\u{19191}\u{191A0}-\u{191D2}\u{1AFF0}-\u{1AFF3}\u{1AFF5}-\u{1AFFB}\u{1AFFD}\u{1AFFE}`,
  String.raw`\u{1B000}-\u{1B128}\u{1B132}\u{1B150}-\u{1B152}\u{1B155}\u{1B164}-\u{1B168}\u{1B170}-\u{1B2FB}`,
  String.raw`\u{1D300}-\u{1D356}\u{1D360}-\u{1D376}\u{1F1AE}\u{1F200}\u{1F202}\u{1F210}-\u{1F219}`,
  String.raw`\u{1F21B}-\u{1F22E}\u{1F230}\u{1F231}\u{1F237}\u{1F23B}`,
  String.raw`\u{1F240}-\u{1F248}\u{1F260}-\u{1F265}\u{1F7DA}\u{20000}-\u{3FFFD}`,
].join("");
const eastAsians = new RegExp(`[${characters}]`, "uy");

const boundaryAscii = Uint8Array.from({ length: 128 }, (item, code) => {
  if (isAsciiWhitespace(code)) {
    return BoundaryFlag.Whitespace;
  }
  if (!isAsciiPunctuation(code)) {
    return BoundaryFlag.None;
  }
  switch (code) {
    case Character.DollarSign:
    case Character.PlusSign:
    case Character.LessThanSign:
    case Character.EqualsSign:
    case Character.GreaterThanSign:
    case Character.CircumflexAccent:
    case Character.GraveAccent:
    case Character.VerticalLine:
    case Character.Tilde:
      return BoundaryFlag.Symbol;
    default:
      return BoundaryFlag.Punctuation;
  }
});

function isNonAsciiWhitespace(code: number): boolean {
  if (code >= Character.EnQuad && code <= Character.HairSpace) {
    return true;
  }
  switch (code) {
    case Character.NoBreakSpace:
    case Character.OghamSpaceMark:
    case Character.LineSeparator:
    case Character.ParagraphSeparator:
    case Character.NarrowNoBreakSpace:
    case Character.MediumMathematicalSpace:
    case Character.IdeographicSpace:
    case Character.ZeroWidthNoBreakSpace:
      return true;
    default:
      return false;
  }
}

function isNonEmojiGeneralUseVs(code: number): boolean {
  return code >= Character.VariationSelector1 && code <= Character.VariationSelector15;
}

function isIdeoVs(code: number): boolean {
  return code >= Character.VariationSelector17 && code <= Character.VariationSelector256;
}

function isCJKAmbiguousPunctuation(base: number, vs: number): boolean {
  return vs === Character.VariationSelector2 && (
    base === Character.LeftSingleQuotationMark ||
    base === Character.RightSingleQuotationMark ||
    base === Character.LeftDoubleQuotationMark ||
    base === Character.RightDoubleQuotationMark
  );
}

function classifyNonAscii(source: string, index: number, code: number, checkCJK: boolean): number {
  if (
    checkCJK && (
      code >= 0x4E00 && code <= 0x9FFF ||
      code >= 0xAC00 && code <= 0xD7A3 ||
      code >= 0x3041 && code <= 0x3096 ||
      code >= 0x30A1 && code <= 0x30FA ||
      code >= 0x20000 && code <= 0x3FFFD
    )
  ) {
    return BoundaryFlag.CJK;
  }
  if (isNonAsciiWhitespace(code)) {
    return BoundaryFlag.Whitespace;
  }
  if (checkCJK && isIdeoVs(code)) {
    return BoundaryFlag.IdeoVs;
  }
  let flags = BoundaryFlag.None;
  if (punctuation.lastIndex = index, punctuation.test(source)) {
    flags = BoundaryFlag.Punctuation;
  }
  else if (symbol.lastIndex = index, symbol.test(source)) {
    flags = BoundaryFlag.Symbol;
  }
  if (
    checkCJK && code >= 0x1100 && (
      code === 0x3099 ||
      code === 0x309A ||
      code >= 0x2FF0 && code <= 0x303E ||
      code >= 0xFF01 && code <= 0xFFBE || (
        eastAsians.lastIndex = index, eastAsians.test(source)
      )
    )
  ) {
    flags |= BoundaryFlag.CJK;
  }
  return flags;
}

function codePointBefore(source: string, end: number): [index: number, code: number] {
  let index = end - 1;
  let code = source.charCodeAt(index);
  if (code >= Character.LowSurrogateStart && code <= Character.LowSurrogateEnd && index > 0) {
    const leading = source.charCodeAt(index - 1);
    if (leading >= Character.HighSurrogateStart && leading <= Character.HighSurrogateEnd) {
      index--;
      code = (leading - Character.HighSurrogateStart << 10) + code - Character.LowSurrogateStart + 0x10000;
    }
  }
  return [index, code];
}

export function boundaryBefore(source: string, end: number, checkCJK: boolean): number {
  if (end <= 0) {
    return BoundaryFlag.Whitespace;
  }
  const unit = source.charCodeAt(end - 1);
  if (unit < 128) {
    return boundaryAscii[unit];
  }
  const [index, code] = codePointBefore(source, end);
  if (checkCJK && isNonEmojiGeneralUseVs(code)) {
    if (index <= 0) {
      return BoundaryFlag.None;
    }
    const [baseIndex, baseCode] = codePointBefore(source, index);
    let baseFlags = baseCode < 128
      ? boundaryAscii[baseCode]
      : classifyNonAscii(source, baseIndex, baseCode, true);
    if (baseFlags & BoundaryFlag.Whitespace) {
      return BoundaryFlag.None;
    }
    baseFlags &= ~BoundaryFlag.IdeoVs;
    if (isCJKAmbiguousPunctuation(baseCode, code)) {
      baseFlags |= BoundaryFlag.CJK;
    }
    return baseFlags;
  }
  return classifyNonAscii(source, index, code, checkCJK);
}

export function boundaryAfter(source: string, start: number, checkCJK: boolean): number {
  if (start >= source.length) {
    return BoundaryFlag.Whitespace;
  }
  let code = source.charCodeAt(start);
  if (code < 128) {
    return boundaryAscii[code];
  }
  if (
    code >= Character.HighSurrogateStart &&
    code <= Character.HighSurrogateEnd &&
    start + 1 < source.length
  ) {
    const trailing = source.charCodeAt(start + 1);
    if (trailing >= Character.LowSurrogateStart && trailing <= Character.LowSurrogateEnd) {
      code = (code - Character.HighSurrogateStart << 10) + trailing - Character.LowSurrogateStart + 0x10000;
    }
  }
  return classifyNonAscii(source, start, code, checkCJK);
}

export function hasInlineColonBoundary(source: string, start: number): boolean {
  if (start <= 0) {
    return true;
  }
  if (source.charCodeAt(start - 1) === Character.Colon) {
    return false;
  }
  return Boolean(
    boundaryBefore(source, start, true) & (
      BoundaryFlag.Whitespace | BoundaryFlag.Punctuation | BoundaryFlag.CJK | BoundaryFlag.IdeoVs
    ),
  );
}
