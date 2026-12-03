import { describe, expect, it } from "vitest";
import { createParser } from "../../packages/satorigear/src/index.ts";

const parser = createParser();

describe("list", () => {
  it("recognizes an ordered-list marker followed by a tab", () => {
    expect(parser.parse("1)\titem\n").children[0]).toMatchObject({
      type: "list",
      ordered: true,
      start: 1,
    });
  });

  it.each([
    {
      name: "tab after space padding",
      source: "> * \tcode\n",
      children: [{ type: "list", children: [{ type: "listItem", children: [{ type: "code", value: "code" }] }] }],
    },
    {
      name: "tab immediately after marker",
      source: "> *\t   code\n",
      children: [{ type: "list", children: [{ type: "listItem", children: [{ type: "paragraph", children: [{ type: "text", value: "code" }] }] }] }],
    },
    {
      name: "tab before list marker",
      source: "> \t* a\n>    > b\n",
      children: [
        { type: "list", children: [{ type: "listItem", children: [{ type: "paragraph", children: [{ type: "text", value: "a" }] }] }] },
        { type: "blockquote", children: [{ type: "paragraph", children: [{ type: "text", value: "b" }] }] },
      ],
    },
    {
      name: "tab continuation indent",
      source: ">   - a\n> \t> b\n",
      children: [
        { type: "list", children: [{ type: "listItem", children: [{ type: "paragraph", children: [{ type: "text", value: "a" }] }] }] },
        { type: "blockquote", children: [{ type: "paragraph", children: [{ type: "text", value: "b" }] }] },
      ],
    },
  ])("measures $name from physical tab stops", ({ source, children }) => {
    expect(parser.parse(source).children[0]).toMatchObject({
      type: "blockquote",
      children,
    });
  });

  it("does not split a lazy continuation line into a sibling list item", () => {
    expect(parser.parse("> 1. a\n2. b\n").children[0]).toMatchObject({
      type: "blockquote",
      children: [{
        type: "list",
        ordered: true,
        start: 1,
        children: [{
          type: "listItem",
          children: [{ type: "paragraph", children: [{ type: "text", value: "a\n2. b" }] }],
        }],
      }],
    });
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

  it("moves a top-level list into the preceding list item", () => {
    const document = parser.createDocument("1. a\n\n  \r\n b\n\n   3. c\n");
    document.edit([{ start: 4, end: 7, text: "*" }]);
    expect(document.tree).toEqual(parser.parse(document.source));
    expect(document.tree.children).toHaveLength(1);
    expect(document.tree.children[0]).toMatchObject({
      type: "list",
      ordered: true,
      start: 1,
      children: [{
        type: "listItem",
        spread: true,
        children: [
          { type: "paragraph", children: [{ value: "a*\nb" }] },
          { type: "list", ordered: true, start: 3 },
        ],
      }],
    });
  });
});
