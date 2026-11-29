import { InlineKind } from "../../../constants/inline.ts";
import { decodeString } from "../../../inline/decode.ts";
import { inlineTokenText } from "../../../inline/tokens.ts";
import { normalizeIdentifier } from "../../utils.ts";
import type { InlineBuildRule } from "../../../inline/profile.ts";

export const inlineBuilds: readonly InlineBuildRule[] = [
  {
    kind: "leaf",
    token: InlineKind.FootnoteReference,
    build(tokenIndex, position, context) {
      const label = inlineTokenText(context.view.text, context.tokens, tokenIndex, 2, 1);
      return {
        type: "footnoteReference",
        identifier: normalizeIdentifier(label),
        label: decodeString(label),
        position,
      };
    },
  },
];
