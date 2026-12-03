import { describe, expect, it } from "vitest";
import { createParser } from "../../packages/satorigear/src/index.ts";

const parser = createParser();
const compositeParser = createParser({
  features: {
    attributes: true,
    component: true,
    footnote: true,
  },
});

describe("link", () => {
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

  it("decodes references and preserves escaped ampersands in link destinations", () => {
    const source = "[a](x&amp;y\u2028z) ![b](x\\&amp;y) [c](<x&amp;y>) [d](unfinished";
    expect(parser.parse(source).children[0]).toMatchObject({
      children: [
        { type: "link", url: "x&y\u2028z" },
        { type: "text", value: " " },
        { type: "image", url: "x&amp;y" },
        { type: "text", value: " " },
        { type: "link", url: "x&y" },
        { type: "text", value: " [d](unfinished" },
      ],
    });
  });

  it("reads continuation lines in resource link titles", () => {
    const cases: readonly [string, Record<string, unknown>][] = [
      [
        "[x](u \"first\nsecond\")",
        { type: "paragraph", children: [{ type: "link", url: "u", title: "first\nsecond" }] },
      ],
      [
        "> [x](u 'first\r\n>     &amp; second')",
        { type: "blockquote", children: [{ children: [{ type: "link", url: "u", title: "first\r\n& second" }] }] },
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

  it("keeps direct links and images unchanged when definitions are added", () => {
    for (const body of ["[label](/direct \"title\")", "![alt](/image)"]) {
      const source = body + "\n\nseparator\n\nlast\n";
      const document = compositeParser.createDocument(source);
      const first = document.tree.children[0];
      document.edit([{ start: source.length, end: source.length, text: "\n[label]: /reference\n[^note]: note\n" }]);
      expect(document.tree).toEqual(compositeParser.parse(document.source));
      expect(document.tree.children[0]).toBe(first);
    }
  });
});
