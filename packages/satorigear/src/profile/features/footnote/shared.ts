import { Character } from "../../../constants/character.ts";
import { isSpaceTabOrLineEnding, normalizeIdentifier } from "../../utils.ts";

export const footnoteDefinitionPrefix = "footnote\0";

interface FootnoteLabel {
  end: number;
  definitionKey: string;
}

export function footnoteLabelEnd(source: string, start: number, limit: number): number | undefined {
  if (
    source.charCodeAt(start) !== Character.LeftSquareBracket ||
    source.charCodeAt(start + 1) !== Character.CircumflexAccent
  ) {
    return;
  }
  const labelStart = start + 2;
  let offset = labelStart;
  while (offset < limit) {
    const code = source.charCodeAt(offset);
    if (isSpaceTabOrLineEnding(code)) {
      return;
    }
    if (code === Character.ReverseSolidus && offset + 1 < limit) {
      if (isSpaceTabOrLineEnding(source.charCodeAt(offset + 1))) {
        return;
      }
      offset += 2;
    }
    else if (code === Character.RightSquareBracket) {
      return offset > labelStart ? offset + 1 : void 0;
    }
    else {
      if (code === Character.LeftSquareBracket) {
        return;
      }
      offset++;
    }
    if (offset - labelStart > 999) {
      return;
    }
  }
}

export function footnoteLabelAt(
  source: string,
  start: number,
  limit: number,
): FootnoteLabel | undefined {
  const end = footnoteLabelEnd(source, start, limit);
  if (end !== void 0) {
    const label = source.slice(start + 2, end - 1);
    return {
      end,
      definitionKey: footnoteDefinitionPrefix + normalizeIdentifier(label),
    };
  }
}
