import { describe, expect, it } from "vitest";
import { createParser } from "../packages/satorigear/src/index.ts";

const parser = createParser();

describe("markdown mdast conversion", () => {
  it("preserves mdast definitions and references", () => {
    expect(parser.parse("[label][id]\n\n[id]: /url \"title\"\n")).toMatchObject({
      type: "root",
      children: [
        {
          type: "paragraph",
          children: [{
            type: "linkReference",
            children: [{ type: "text", value: "label" }],
            identifier: "id",
            label: "id",
            referenceType: "full",
          }],
        },
        {
          type: "definition",
          identifier: "id",
          label: "id",
          title: "title",
          url: "/url",
        },
      ],
    });
  });

  it("reassociates overlapping references", () => {
    expect(parser.parse("[foo][bar][baz]\n\n[baz]: /url\n").children[0]).toMatchObject({
      type: "paragraph",
      children: [
        { type: "text", value: "[foo]" },
        {
          type: "linkReference",
          children: [{ type: "text", value: "bar" }],
          identifier: "baz",
          label: "baz",
          referenceType: "full",
        },
      ],
    });
  });

  it("replaces control character references", () => {
    expect(parser.parse("&#128;").children[0]).toMatchObject({
      children: [{ type: "text", value: "�" }],
    });
  });

  it("keeps decoded whitespace distinct from source line suffixes", () => {
    expect(parser.parse("&#9;  \n").children[0]).toEqual({
      type: "paragraph",
      children: [{
        type: "text",
        value: "\t",
        position: {
          start: { line: 1, column: 1, offset: 0 },
          end: { line: 1, column: 5, offset: 4 },
        },
      }],
      position: {
        start: { line: 1, column: 1, offset: 0 },
        end: { line: 1, column: 7, offset: 6 },
      },
    });
    expect(parser.parse("x&#9;  \n").children[0]).toMatchObject({
      children: [{
        type: "text",
        value: "x\t",
        position: { end: { line: 1, column: 6, offset: 5 } },
      }],
      position: { end: { line: 1, column: 8, offset: 7 } },
    });
  });

  it("removes fence indentation only at physical line starts", () => {
    expect(parser.parse(" ```\n x\u2028 y\n ```\n").children[0]).toMatchObject({
      type: "code",
      value: "x\u2028 y",
    });
  });

  it("maps source offsets to mdast positions", () => {
    const tree = parser.parse("  foo  \nbar\n");
    expect(tree.position).toEqual({
      start: { line: 1, column: 1, offset: 0 },
      end: { line: 3, column: 1, offset: 12 },
    });
    expect(tree.children[0].position).toEqual({
      start: { line: 1, column: 3, offset: 2 },
      end: { line: 2, column: 4, offset: 11 },
    });
  });

  it("recognizes the bounded ordered-list marker forms", () => {
    expect(parser.parse("123456789. item\n").children[0]).toMatchObject({
      type: "list",
      ordered: true,
      start: 123456789,
    });
    expect(parser.parse("1)\titem\n").children[0]).toMatchObject({
      type: "list",
      ordered: true,
      start: 1,
    });
    expect(parser.parse("1234567890. item\n").children[0]).toMatchObject({ type: "paragraph" });
  });

  it.each(["\n", "\r", "\r\n"])("detects list spread across %j line endings", (ending) => {
    expect(parser.parse(`- first${ending}${ending}- second${ending}`).children[0]).toMatchObject({
      type: "list",
      spread: true,
    });
  });

  it.each([
    { name: "nested quote blanks", source: "* a\n  > b\n  >\n  c\n", spread: false },
    { name: "indented code trailing blanks", source: "-     code\n\n  para\n", spread: true },
  ])("attributes $name to the direct list container", ({ source, spread }) => {
    expect(parser.parse(source).children[0]).toMatchObject({
      type: "list",
      children: [{ spread }],
    });
  });

  it("updates list-item spread when an edit adds or removes blank separation", () => {
    const document = parser.createDocument("- a\n  b\n");
    document.edit([{ start: 4, end: 4, text: "\n" }]);
    expect(document.tree).toEqual(parser.parse(document.source));
    expect(document.tree.children[0]).toMatchObject({ children: [{ spread: true }] });

    document.edit([{ start: 4, end: 5, text: "" }]);
    expect(document.tree).toEqual(parser.parse(document.source));
    expect(document.tree.children[0]).toMatchObject({ children: [{ spread: false }] });
  });

  it("maps soft line endings across stripped block quote prefixes", () => {
    const tree = parser.parse("> one\n> two\n");
    expect(tree.children[0]).toMatchObject({
      type: "blockquote",
      children: [{
        type: "paragraph",
        children: [{
          type: "text",
          value: "one\ntwo",
          position: {
            start: { line: 1, column: 3, offset: 2 },
            end: { line: 2, column: 6, offset: 11 },
          },
        }],
      }],
    });
  });

  it("keeps stripped block quote prefixes out of inline containers", () => {
    const tree = parser.parse("> a *b\n> c* d\n");
    expect(tree.children[0]).toMatchObject({
      type: "blockquote",
      children: [{
        type: "paragraph",
        children: [
          { type: "text", value: "a " },
          {
            type: "emphasis",
            children: [{
              type: "text",
              value: "b\nc",
              position: {
                start: { line: 1, column: 6, offset: 5 },
                end: { line: 2, column: 4, offset: 10 },
              },
            }],
          },
          { type: "text", value: " d" },
        ],
      }],
    });
  });

  it("extends hard breaks across stripped block quote prefixes", () => {
    const tree = parser.parse("> a  \n> b\n");
    expect(tree.children[0]).toMatchObject({
      type: "blockquote",
      children: [{
        type: "paragraph",
        children: [
          { type: "text", value: "a" },
          {
            type: "break",
            position: {
              start: { line: 1, column: 4, offset: 3 },
              end: { line: 2, column: 1, offset: 6 },
            },
          },
          { type: "text", value: "b" },
        ],
      }],
    });
  });

  it.each([
    { name: "LF", ending: "\n", breakEnd: 7 },
    { name: "CR", ending: "\r", breakEnd: 7 },
    { name: "CRLF", ending: "\r\n", breakEnd: 9 },
  ])("maps $name line boundaries at the document edges", ({ ending, breakEnd }) => {
    const source = `${ending}> a  ${ending}> b${ending}`;
    const tree = parser.parse(source);
    const quote = tree.children[0];
    if (quote?.type !== "blockquote") {
      throw new Error("Expected a block quote");
    }
    const paragraph = quote.children[0];
    if (paragraph?.type !== "paragraph") {
      throw new Error("Expected a paragraph");
    }

    expect(tree.position).toMatchObject({ start: { offset: 0 }, end: { offset: source.length } });
    expect(paragraph.children[1]).toMatchObject({
      type: "break",
      position: { end: { line: 3, column: 1, offset: breakEnd } },
    });
  });

  it("uses original delimiter run lengths for the rule of three", () => {
    const tree = parser.parse("*****b___(__\n___**_.****(__*****\n");
    expect(tree.children).toMatchObject([{
      type: "paragraph",
      children: [
        {
          type: "emphasis",
          children: [{
            type: "strong",
            children: [
              {
                type: "strong",
                children: [{ type: "text", value: "b___(__\n___" }],
              },
              { type: "text", value: "_.****(__" },
            ],
          }],
        },
        { type: "text", value: "**" },
      ],
    }]);
  });

  it.each([
    "a".repeat(999),
    "🙂".repeat(999),
    "a".repeat(997) + "\\]",
    "a".repeat(995) + "\r\n\\]🙂",
  ])("resolves a full reference at the label limit", (label) => {
    const source = `[text][${label}]\n\n[${label}]: /url`;
    expect(parser.parse(source).children).toMatchObject([
      { children: [{ type: "linkReference", referenceType: "full" }] },
      { type: "definition" },
    ]);
  });

  it("checks the raw label length before definition lookup", () => {
    const long = "a" + " ".repeat(997) + "\\]";
    for (const reference of [`[text][${long}]`, `[${long}][]`]) {
      const source = `${reference}\n\n[a \\]]: /url`;
      expect(parser.parse(source).children[0]).toMatchObject({
        children: [{ type: "text", value: reference.replace("\\]", "]") }],
      });
    }
    expect(parser.parse(`[${long}]: /url`).children[0].type).toBe("paragraph");
  });

  it("retains nonbreaking spaces at reference label boundaries", () => {
    const source = "[tag] and [tag\u00a0]\n\n[tag\u00a0]: /url";
    expect(parser.parse(source).children).toMatchObject([
      {
        type: "paragraph",
        children: [
          { type: "text", value: "[tag] and " },
          { type: "linkReference", identifier: "tag\u00a0", label: "tag\u00a0", referenceType: "shortcut" },
        ],
      },
      { type: "definition", identifier: "tag\u00a0", url: "/url" },
    ]);
  });

  it("includes a quoted child's final line ending in the quote position", () => {
    for (const source of ["><!--\r\n", "> ```\n"]) {
      const end = { line: 2, column: 1, offset: source.length };
      const quote = parser.parse(source).children[0];
      expect(quote).toMatchObject({ position: { end }, children: [{ position: { end } }] });
      if (quote.type === "blockquote") {
        expect(quote.position!.end).not.toBe(quote.children[0].position!.end);
      }
    }
  });

  it("reads continuation lines in resource and definition titles", () => {
    const cases: [string, Record<string, unknown>][] = [
      [
        "[x](u \"first\nsecond\")",
        { type: "paragraph", children: [{ type: "link", url: "u", title: "first\nsecond" }] },
      ],
      [
        "> [x](u 'first\r\n>     &amp; second')",
        { type: "blockquote", children: [{ children: [{ type: "link", url: "u", title: "first\r\n& second" }] }] },
      ],
      [
        "[x]: u \"first\r\n    &amp; second\"",
        { type: "definition", url: "u", title: "first\r\n& second" },
      ],
      [
        "[x](u \"first\n\nsecond\")",
        { type: "paragraph", children: [{ type: "text", value: "[x](u \"first" }] },
      ],
      [
        "[a](u (first\n[b](v (second\\) line) tail [c](w (third))",
        {
          type: "paragraph",
          children: [
            { type: "text", value: "[a](u (first\n[b](v (second) line) tail " },
            { type: "link", url: "w", title: "third" },
          ],
        },
      ],
    ];
    for (const [source, expected] of cases) {
      expect(parser.parse(source).children[0]).toMatchObject(expected);
    }
  });

  it("splits fenced code info before it decodes character references", () => {
    for (const [info, lang, meta] of [
      ["a&#32;b", "a b", null],
      ["a&#32;b rest", "a b", "rest"],
      ["a &#32;rest", "a", " rest"],
    ] as const) {
      expect(parser.parse("~~~" + info).children[0]).toMatchObject({ type: "code", lang, meta });
    }
  });

  it("keeps an unfinished inline comment as text", () => {
    const document = parser.createDocument("before <!-- *draft*");
    expect(document.tree).toEqual(parser.parse(document.source));
    expect(document.tree.children[0]).toMatchObject({
      children: [
        { type: "text", value: "before <!-- " },
        { type: "emphasis", children: [{ type: "text", value: "draft" }] },
      ],
    });

    const end = document.source.length;
    document.edit([{ start: end, end, text: " -->" }]);
    expect(document.tree).toEqual(parser.parse(document.source));
    expect(document.tree.children[0]).toMatchObject({
      children: [{ type: "text", value: "before " }, { type: "html", value: "<!-- *draft* -->" }],
    });

    for (const [source, children] of [
      ["before <!--@a.example>", [{ type: "text", value: "before <!--@a.example>" }]],
      ["before <!--@a.example> tail -->", [{ type: "text", value: "before " }, { type: "html", value: "<!--@a.example> tail -->" }]],
    ] as const) {
      expect(parser.parse(source).children[0]).toMatchObject({ children });
    }
  });

  it("recognizes URI and email autolinks at their grammar boundaries", () => {
    const cases: readonly [string, string | null][] = [
      ["http:", "http:"],
      ["http:a\x7f", null],
      ["x@y", "mailto:x@y"],
      ["x@a--b", "mailto:x@a--b"],
      ["x@a-", null],
      ["x@" + "a".repeat(63), "mailto:x@" + "a".repeat(63)],
      ["x@" + "a".repeat(64), null],
    ];
    for (const [target, url] of cases) {
      const source = `See <${target}>`;
      expect(parser.parse(source).children[0]).toMatchObject({
        children: url
          ? [{ type: "text", value: "See " }, { type: "link", url, children: [{ type: "text", value: target }] }]
          : [{ type: "text", value: source }],
      });
    }
  });
});
