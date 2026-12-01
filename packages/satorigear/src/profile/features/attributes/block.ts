import type { Blockquote, List, ListItem } from "mdast";
import { BlockKind } from "../../../constants/block.ts";
import type { BlockFeature } from "../../../block/profile.ts";

function promoteParagraphAttributes(owner: Blockquote | ListItem): void {
  const paragraph = owner.children.length === 1 ? owner.children[0] : void 0;
  if (paragraph?.type !== "paragraph" || !paragraph.attributes) {
    return;
  }
  owner.attributes = paragraph.attributes;
  // Deleting attributes here puts the paragraph in V8 dictionary mode.
  owner.children[0] = {
    type: "paragraph",
    children: paragraph.children,
    position: paragraph.position,
  };
}

export const blockDecorators: BlockFeature["decorators"] = [
  {
    token: [
      BlockKind.UnorderedListOpen,
      BlockKind.OrderedListOpen,
    ],
    decorate(build) {
      return (tokenStart, context) => {
        const result = build(tokenStart, context) as List;
        if (!result.spread) {
          for (const item of result.children) {
            if (!item.spread) {
              promoteParagraphAttributes(item);
            }
          }
        }
        return result;
      };
    },
  },
  {
    token: BlockKind.BlockQuoteOpen,
    decorate(build) {
      return (tokenStart, context) => {
        const result = build(tokenStart, context) as Blockquote;
        promoteParagraphAttributes(result);
        return result;
      };
    },
  },
];
