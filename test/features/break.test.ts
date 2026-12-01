import { describe, expect, it } from "vitest";
import { createParser } from "../../packages/satorigear/src/index.ts";

const parser = createParser();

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
});
