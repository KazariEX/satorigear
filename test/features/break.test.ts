import { describe, expect, it } from "vitest";
import { createParser } from "../../packages/satorigear/src/index.ts";

const parser = createParser();
const breaksParser = createParser({ features: { breaks: true } });
const componentParser = createParser({ features: { breaks: true, component: true } });

describe("break", () => {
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

  it("converts soft line endings across LF, CR, and CRLF when breaks is enabled", () => {
    const quote = (children: unknown[]) => ({
      type: "blockquote",
      children: [{ type: "paragraph", children: [{ type: "emphasis", children }] }],
    });
    for (const ending of ["\n", "\r", "\r\n"]) {
      const source = `> *a ${ending}> b*${ending}`;
      expect(parser.parse(source).children[0]).toMatchObject(quote([{ type: "text", value: "a\nb" }]));
      const tree = breaksParser.parse(source);
      expect(tree.children[0]).toMatchObject(quote([
        { type: "text", value: "a" },
        {
          type: "break",
          position: {
            start: { line: 1, column: 5, offset: 4 },
            end: { line: 2, column: 1, offset: 5 + ending.length },
          },
        },
        { type: "text", value: "b" },
      ]));
      expect(breaksParser.createDocument(source).tree).toEqual(tree);
    }
  });

  it("converts visible line endings while preserving code, entities, and link titles", () => {
    const source = [
      "a\nb  \nc\\\nd",
      "`a\nb` &#10; [x](u \"a\nb\")",
      "orphan ](u \"a\nb\")",
      "[outer [inner](u)](outer \"a\nb\")",
    ].join("\n\n");
    expect(breaksParser.parse(source).children).toMatchObject([
      {
        type: "paragraph",
        children: [
          { type: "text", value: "a" },
          { type: "break" },
          { type: "text", value: "b" },
          { type: "break" },
          { type: "text", value: "c" },
          { type: "break" },
          { type: "text", value: "d" },
        ],
      },
      {
        type: "paragraph",
        children: [
          { type: "inlineCode" },
          { type: "text", value: " \n " },
          { type: "link", title: "a\nb" },
        ],
      },
      {
        type: "paragraph",
        children: [
          { type: "text", value: "orphan ](u \"a" },
          { type: "break" },
          { type: "text", value: "b\")" },
        ],
      },
      {
        type: "paragraph",
        children: [
          { type: "text", value: "[outer " },
          { type: "link", url: "u" },
          { type: "text", value: "](outer \"a" },
          { type: "break" },
          { type: "text", value: "b\")" },
        ],
      },
    ]);
  });

  it("preserves hard break start offsets after trailing tabs and backslashes", () => {
    for (const [start, suffix] of [["a", "b"], ["orphan ](u \"a", "b\")"]] as const) {
      for (const [prefix, retained] of [["\t  ", 1], ["\\", 0], ["\\\\", 2]] as const) {
        expect(breaksParser.parse(`${start}${prefix}\n${suffix}`).children[0]).toMatchObject({
          children: [
            { type: "text" },
            { type: "break", position: { start: { offset: start.length + retained } } },
            { type: "text" },
          ],
        });
      }
    }
  });

  it("keeps line endings visible around inline component labels", () => {
    for (const [label, prefix] of [["[x]", ""], ["[]", "[]"]] as const) {
      expect(componentParser.parse(`:foo${label}(url "a\r\nb")`).children[0]).toMatchObject({
        children: [
          { type: "inlineComponent" },
          { type: "text", value: `${prefix}(url "a` },
          { type: "break" },
          { type: "text", value: "b\")" },
        ],
      });
    }
    for (const [tail, title] of [["(outer)", null], ["(outer \"title\")", "title"]] as const) {
      expect(componentParser.parse(`[:Badge[[nested](u "a\nb")]]${tail}`).children[0]).toMatchObject({
        children: [{
          type: "link",
          url: "outer",
          title,
          children: [{
            type: "inlineComponent",
            name: "badge",
            children: [
              { type: "text", value: "[nested](u \"a" },
              { type: "break" },
              { type: "text", value: "b\")" },
            ],
          }],
        }],
      });
    }
  });

  it("adds and removes soft breaks when editing a paragraph", () => {
    const document = breaksParser.createDocument("a b");
    for (const text of ["\r\n", " "]) {
      document.edit([{ start: 1, end: document.source.length - 1, text }]);
      expect(document.tree).toEqual(breaksParser.parse(document.source));
    }
  });

  it("keeps line endings in a link title when an edit completes its opening label", () => {
    const document = breaksParser.createDocument("x](u \"a\nb\")");
    document.edit([{ start: 0, end: 0, text: "[" }]);
    expect(document.tree.children[0]).toMatchObject({
      children: [{ type: "link", title: "a\nb" }],
    });
    expect(document.tree).toEqual(breaksParser.parse(document.source));
  });

  it("updates visible line endings when a definition claims a reference label", () => {
    const source = "[a][x](u \"b\nc\")";
    const document = breaksParser.createDocument(source);
    for (const text of ["\n\n[x]: /", ""]) {
      document.edit([{ start: source.length, end: document.source.length, text }]);
      expect(document.tree).toEqual(breaksParser.parse(document.source));
      expect(document.tree.children[0]).toMatchObject({
        children: text
          ? [{ type: "linkReference" }, { type: "text" }, { type: "break" }, { type: "text" }]
          : [{ type: "text" }, { type: "link", title: "b\nc" }],
      });
    }
  });
});
