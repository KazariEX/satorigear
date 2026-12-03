import { describe, expect, it } from "vitest";
import { createParser } from "../../packages/satorigear/src/index.ts";

const parser = createParser();

describe("code", () => {
  it("splits fenced code info before it decodes character references", () => {
    for (const [info, lang, meta] of [
      ["a&#32;b", "a b", null],
      ["a&#32;b rest", "a b", "rest"],
      ["a &#32;rest", "a", " rest"],
    ] as const) {
      expect(parser.parse("~~~" + info).children[0]).toMatchObject({ type: "code", lang, meta });
    }
  });

  it("removes fence indentation only at physical line starts", () => {
    expect(parser.parse(" ```\n x\u2028 y\n ```\n").children[0]).toMatchObject({
      type: "code",
      value: "x\u2028 y",
    });
  });

  it("removes indented code columns using physical tab stops", () => {
    expect(parser.parse("> \t   code\n").children[0]).toMatchObject({
      type: "blockquote",
      children: [{ type: "code", value: " code" }],
    });
  });

  it.each([
    { name: "opening fence indent", source: "> \t```\n>   code\n> ```\n" },
    { name: "closing fence indent", source: "> \t```\n>   code\n> \t```\n" },
  ])("measures $name from physical tab stops", ({ source }) => {
    expect(parser.parse(source).children[0]).toMatchObject({
      type: "blockquote",
      children: [{ type: "code", value: "code" }],
    });
  });

  it.each([
    { name: "single escaped backtick", source: "\\``foo`", prefix: "`" },
    { name: "multiple escaped backticks", source: "\\`\\``foo`", prefix: "``" },
  ])("parses a code span after a $name", ({ source, prefix }) => {
    expect(parser.parse(source).children[0]).toMatchObject({
      type: "paragraph",
      children: [
        { type: "text", value: prefix },
        { type: "inlineCode", value: "foo" },
      ],
    });
  });

  it("includes later paragraphs in a code block when its closing fence is removed", () => {
    const source = "before\n\n```\ncode\n```\n\none\n\ntwo\n\nthree\n";
    const document = parser.createDocument(source);
    const closer = source.lastIndexOf("```");

    document.edit([{ start: closer, end: closer + 3, text: "not" }]);

    expect(document.tree).toEqual(parser.parse(document.source));
  });
});
