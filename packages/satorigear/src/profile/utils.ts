import { Character } from "../constants/character.ts";

// A code point or a CRLF line ending occupies at most two UTF-16 units.
export const maximumLabelUnits = 2 * 999;
const malformedLabel = /^.{1000,}/su;

// Definitions and references both validate the raw label before folding whitespace.
export function referenceIdentifier(label: string): string {
  if (
    label.length > 999 && (
      label.length > maximumLabelUnits || malformedLabel.test(label.replaceAll("\r\n", "\n"))
    )
  ) {
    return "";
  }
  return normalizeIdentifier(label);
}

export function isAsciiDigit(code: number): boolean {
  return code >= Character.DigitZero && code <= Character.DigitNine;
}

export function isAsciiLetter(code: number): boolean {
  return (
    code >= Character.LatinCapitalLetterA && code <= Character.LatinCapitalLetterZ ||
    code >= Character.LatinSmallLetterA && code <= Character.LatinSmallLetterZ
  );
}

export function isLowercaseLetter(code: number): boolean {
  return code >= Character.LatinSmallLetterA && code <= Character.LatinSmallLetterZ;
}

export function isUppercaseLetter(code: number): boolean {
  return code >= Character.LatinCapitalLetterA && code <= Character.LatinCapitalLetterZ;
}

export function isAsciiPunctuation(code: number): boolean {
  return (
    code >= Character.ExclamationMark && code <= Character.Solidus ||
    code >= Character.Colon && code <= Character.CommercialAt ||
    code >= Character.LeftSquareBracket && code <= Character.GraveAccent ||
    code >= Character.LeftCurlyBracket && code <= Character.Tilde
  );
}

export function isAsciiWhitespace(code: number): boolean {
  return (
    code === Character.Space ||
    code >= Character.CharacterTabulation && code <= Character.CarriageReturn
  );
}

export function isSpaceOrLineEnding(code: number): boolean {
  return (
    code === Character.Space ||
    code === Character.LineFeed ||
    code === Character.CarriageReturn
  );
}

export function isSpaceTabOrLineEnding(code: number): boolean {
  return (
    code === Character.Space ||
    code === Character.LineFeed ||
    code === Character.CarriageReturn ||
    code === Character.CharacterTabulation
  );
}

const nonSpaceAndLineEnding = /[^ \r\n]/;

export function hasInlinePadding(value: string): boolean {
  return (
    isSpaceOrLineEnding(value.charCodeAt(0)) &&
    isSpaceOrLineEnding(value.charCodeAt(value.length - 1)) &&
    nonSpaceAndLineEnding.test(value)
  );
}

const identifierNeedsCleanup = /[^\x20-\x7E]|^ | $| {2}/;
const identifierWhitespace = /[ \t\r\n]+/g;
const identifierPadding = /^ | $/g;

/**
 * Fast replacement of [`micromark-util-normalize-identifier`](
 *   https://github.com/micromark/micromark/tree/main/packages/micromark-util-normalize-identifier
 * ).
 */
export function normalizeIdentifier(identifier: string): string {
  return (
    // Printable ASCII with single interior spaces needs only lowercase folding.
    identifierNeedsCleanup.test(identifier)
      ? identifier.replace(identifierWhitespace, " ").replace(identifierPadding, "").toLowerCase().toUpperCase()
      : identifier
  ).toLowerCase();
}
