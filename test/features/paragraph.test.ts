import { describe, expect, it } from "vitest";
import { createParser } from "../../packages/satorigear/src/index.ts";

const parser = createParser();

describe("paragraph", () => {
  it("strips leading tabs on continuation lines", () => {
    for (const source of ["a\n\tb\n", "a\n \tb\n"]) {
      expect(parser.parse(source).children[0]).toMatchObject({
        type: "paragraph",
        children: [{ type: "text", value: "a\nb" }],
      });
    }
  });

  it("allows block interruption after a physical tab within three indent columns", () => {
    expect(parser.parse("> a\n> \t# foo\n").children[0]).toMatchObject({
      type: "blockquote",
      children: [
        { type: "paragraph", children: [{ type: "text", value: "a" }] },
        { type: "heading", depth: 1, children: [{ type: "text", value: "foo" }] },
      ],
    });
  });
});
