import { Character } from "../../../constants/character.ts";
import { isAsciiDigit, isAsciiLetter, isLowercaseLetter, isUppercaseLetter } from "../../utils.ts";

export function componentNameEnd(source: string, start: number, block: boolean): number | undefined {
  let code = source.charCodeAt(start);
  if (!isAsciiLetter(code) && code !== Character.DollarSign) {
    return;
  }
  let end = start + 1;
  while (end < source.length) {
    code = source.charCodeAt(end);
    if (
      !isAsciiLetter(code) &&
      !isAsciiDigit(code) &&
      code !== Character.DollarSign &&
      code !== Character.LowLine &&
      code !== Character.HyphenMinus && (
        !block || code !== Character.FullStop
      )
    ) {
      break;
    }
    end++;
  }
  return end;
}

function isNameSeparator(code: number): boolean {
  return (
    code === Character.HyphenMinus ||
    code === Character.LowLine ||
    code === Character.Solidus ||
    code === Character.FullStop
  );
}

export function normalizeComponentName(value: string): string {
  let result = "";
  for (let index = 0; index < value.length;) {
    if (isNameSeparator(value.charCodeAt(index))) {
      index++;
      continue;
    }
    const start = index++;
    while (index < value.length) {
      const code = value.charCodeAt(index);
      // The P starts a new word in both `camelParser` and `HTMLParser`.
      if (
        isNameSeparator(code) ||
        isUppercaseLetter(code) && (
          isLowercaseLetter(value.charCodeAt(index - 1)) ||
          isLowercaseLetter(value.charCodeAt(index + 1))
        )
      ) {
        break;
      }
      index++;
    }
    if (result) {
      result += "-";
    }
    result += value.slice(start, index);
  }
  return result.toLowerCase();
}
