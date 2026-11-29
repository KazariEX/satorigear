import { createFence } from "../../../block/fence.ts";
import { Character } from "../../../constants/character.ts";
import { decodeString } from "../../../inline/decode.ts";
import type { BlockFeature } from "../../../block/profile.ts";

export const blockStarts: BlockFeature["starts"] = [
  createFence({
    marker: Character.DollarSign,
    minimumLength: 2,
    normalizeEndings: false,
    allowMarkerInInfo: false,
    build: (info, value) => ({
      type: "math",
      meta: decodeString(info) || null,
      value,
      position: void 0,
    }),
  }),
];
