import { describe, expect, it } from "vitest";
import { createParser } from "../../packages/satorigear/src/index.ts";

const parser = createParser();

describe("formatting", () => {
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
});
