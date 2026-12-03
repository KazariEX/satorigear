// Structural roles index token ranges; inline content is represented by owned chunks.
export const enum BlockRole {
  Raw,
  Open = 1 << 6,
  Close = 3 << 6,
  Leaf = 4 << 6,
}

export const enum BlockKind {
  None,
  InlineChunk,
  BlockComponentAttributes,

  Heading1Open = BlockRole.Open,
  Heading2Open,
  Heading3Open,
  Heading4Open,
  Heading5Open,
  Heading6Open,
  BlockQuoteOpen,
  UnorderedListOpen,
  OrderedListOpen,
  ListItemOpen,
  UncheckedTaskItemOpen,
  CheckedTaskItemOpen,
  FootnoteDefinitionOpen,
  ParagraphOpen,
  TableOpen,
  TableRowOpen,
  TableCellOpen,
  BlockComponentOpen,
  BlockComponentSlotOpen,
  BlockComponentLabelOpen,

  BlockQuoteClose = BlockRole.Close,
  ListItemClose,
  ListItemSpreadClose,
  ListClose,
  ListSpreadClose,
  FootnoteDefinitionClose,
  TableClose,
  TableRowClose,
  BlockComponentClose,
  BlockComponentSlotClose,

  DirectNode = BlockRole.Leaf,
  Frontmatter,
  BlockComponentYamlProps,
  TableAlignNone,
  TableAlignLeft,
  TableAlignRight,
  TableAlignCenter,
}

export const paddedLineFeed = Symbol();
