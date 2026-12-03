// The high bits distinguish raw markers, text, leaves, pairs, and decorators.
export const enum InlineRole {
  Raw,
  Text = 1 << 6,
  Leaf = 2 << 6,
  Pair = 3 << 6,
  Decorate = 4 << 6,
}

export const enum InlineKind {
  None,

  // Unmatched markers are read back from the source as literal text.
  AsteriskRun,
  UnderscoreRun,
  TildeRun,
  ImageOpen,
  BracketOpen,
  BracketClose,

  LiteralText = InlineRole.Text,
  Escape,
  Entity,
  Newline,
  // An unmatched resource tail still decodes escapes and entities.
  LinkTail,

  HardBreak = InlineRole.Leaf,
  CodeSpan,
  InlineHtml,
  Autolink,
  FootnoteReference,
  MathText,
  Binding,
  Emoji,
  InlineComponent,

  // Pair kinds alternate even opens and odd closes; resolution keeps them properly nested.
  EmphasisOpen = InlineRole.Pair,
  EmphasisClose,
  StrongOpen,
  StrongClose,
  DeleteOpen,
  DeleteClose,
  LinkOpen,
  LinkClose,
  ImageLinkOpen,
  ImageLinkClose,
  ReferenceOpen,
  ReferenceClose,
  ImageReferenceOpen,
  ImageReferenceClose,
  InlineSpanOpen,
  InlineSpanClose,
  InlineComponentOpen,
  InlineComponentClose,

  Attributes = InlineRole.Decorate,
}
