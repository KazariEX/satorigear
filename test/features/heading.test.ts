import { describe, expect, it } from "vitest";
import { createParser } from "../../packages/satorigear/src/index.ts";

const parser = createParser();

describe("heading", () => {
  it("updates ATX heading depth, text, and position", () => {
    const document = parser.createDocument("  ### title ###  \n\nsuffix");
    expect(document.tree.children[0]).toMatchObject({
      type: "heading",
      depth: 3,
      children: [{ value: "title" }],
      position: {
        start: { line: 1, column: 3, offset: 2 },
        end: { line: 1, column: 18, offset: 17 },
      },
    });

    document.edit([{ start: 2, end: 5, text: "######" }]);
    expect(document.tree).toEqual(parser.parse(document.source));
    expect(document.tree.children[0]).toMatchObject({
      depth: 6,
      position: { end: { line: 1, column: 21, offset: 20 } },
    });

    document.edit([{ start: 9, end: 14, text: "" }]);
    expect(document.tree).toEqual(parser.parse(document.source));
    expect(document.tree.children[0]).toMatchObject({
      type: "heading",
      depth: 6,
      children: [],
      position: { end: { line: 1, column: 16, offset: 15 } },
    });

    document.edit([{ start: 0, end: 2, text: "" }]);
    expect(document.tree).toEqual(parser.parse(document.source));
  });

  it("turns a paragraph into a setext heading and back", () => {
    const document = parser.createDocument("alpha\nbeta");
    document.edit([{ start: 6, end: 6, text: "  " }]);
    expect(document.tree).toEqual(parser.parse(document.source));
    expect(document.tree.children[0]).toMatchObject({
      type: "paragraph",
      children: [{ value: "alpha\nbeta", position: { end: { line: 2, column: 7, offset: 12 } } }],
    });

    document.edit([{ start: 6, end: 8, text: "" }]);
    expect(document.tree).toEqual(parser.parse("alpha\nbeta"));

    document.edit([{ start: 10, end: 10, text: "\n---" }]);
    expect(document.tree).toEqual(parser.parse(document.source));
    expect(document.tree.children[0]).toMatchObject({
      type: "heading",
      depth: 2,
      children: [{ value: "alpha\nbeta" }],
      position: { end: { line: 3, column: 4, offset: 14 } },
    });

    document.edit([{ start: 10, end: 14, text: "" }]);
    expect(document.tree).toEqual(parser.parse("alpha\nbeta"));
  });
});
