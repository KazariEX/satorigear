import { Character } from "../constants/character.ts";
import { isAsciiDigit, isAsciiLetter, isAsciiPunctuation } from "../profile/utils.ts";
import { entities } from "./entities.ts";

const numeric = /&#(?:x[0-9a-f]{1,6}|\d{1,7});/iy;

export function characterReferenceEnd(source: string, start: number): number {
  const first = source.charCodeAt(start + 1);
  if (first === Character.NumberSign) {
    numeric.lastIndex = start;
    return numeric.test(source) ? numeric.lastIndex : -1;
  }
  if (isAsciiLetter(first)) {
    // The longest named reference has 31 characters between "&" and ";".
    for (let offset = start + 2; offset <= start + 32; offset++) {
      const code = source.charCodeAt(offset);
      if (code === Character.Semicolon) {
        return offset + 1;
      }
      if (!isAsciiLetter(code) && !isAsciiDigit(code)) {
        break;
      }
    }
  }
  return -1;
}

/** Decodes a reference whose full extent, including its semicolon, is known. */
export function decodeReference(source: string, start: number, end: number): string | undefined {
  if (source.charCodeAt(start + 1) !== Character.NumberSign) {
    return entities[source.slice(start + 1, end - 1)];
  }
  const hex = (source.charCodeAt(start + 2) | 32) === Character.LatinSmallLetterX;
  const radix = hex ? 16 : 10;
  let point = 0;
  for (let offset = start + (hex ? 3 : 2); offset < end - 1; offset++) {
    const digit = source.charCodeAt(offset);
    point = point * radix + (
      digit <= Character.DigitNine
        ? digit - Character.DigitZero
        : (digit | 32) - Character.LatinSmallLetterA + 10
    );
  }

  // Markdown replaces disallowed controls, surrogate code points and Unicode noncharacters.
  if (
    point < Character.CharacterTabulation ||
    point === Character.LineTabulation ||
    point > Character.CarriageReturn && point < Character.Space ||
    point >= Character.Delete && point <= Character.C1ControlEnd ||
    point >= Character.HighSurrogateStart && point <= Character.LowSurrogateEnd ||
    point >= Character.NoncharacterRangeStart && point <= Character.NoncharacterRangeEnd ||
    (point & 0xFFFF) >= Character.PlaneEndNoncharacterStart ||
    point > Character.MaxCodePoint
  ) {
    point = Character.ReplacementCharacter;
  }
  return String.fromCodePoint(point);
}

function decodeFrom(source: string, ampersand: number, backslash: number): string {
  let copied: number | undefined;
  let result = "";
  while (ampersand >= 0 || backslash >= 0) {
    const escape = backslash >= 0 && (ampersand < 0 || backslash < ampersand);
    const start = escape ? backslash : ampersand;
    let end = start + 1;
    let value: string | undefined;
    if (escape) {
      if (isAsciiPunctuation(source.charCodeAt(end))) {
        value = source[end];
        end++;
      }
    }
    else {
      const referenceEnd = characterReferenceEnd(source, start);
      if (referenceEnd >= 0) {
        end = referenceEnd;
        value = decodeReference(source, start, end);
      }
    }
    if (value !== void 0) {
      result += source.slice(copied, start) + value;
      copied = end;
    }
    // An escape can consume the next ampersand or backslash as well.
    if (ampersand >= 0 && ampersand < end) {
      ampersand = source.indexOf("&", end);
    }
    if (backslash >= 0 && backslash < end) {
      backslash = source.indexOf("\\", end);
    }
  }
  return copied ? result + source.slice(copied) : source;
}

export function decodeEntities(source: string): string {
  const ampersand = source.indexOf("&");
  return ampersand < 0 ? source : decodeFrom(source, ampersand, -1);
}

/**
 * Fast replacement of [`micromark-util-decode-string`](
 *   https://github.com/micromark/micromark/tree/main/packages/micromark-util-decode-string
 * ).
 */
export function decodeString(source: string): string {
  const ampersand = source.indexOf("&");
  const backslash = source.indexOf("\\");
  return ampersand < 0 && backslash < 0 ? source : decodeFrom(source, ampersand, backslash);
}
