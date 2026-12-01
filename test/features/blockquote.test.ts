import { describe, expect, it } from "vitest";
import { createParser } from "../../packages/satorigear/src/index.ts";

const parser = createParser();

describe("blockquote", () => {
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
});
