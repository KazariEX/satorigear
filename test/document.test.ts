// Covers Document API contracts and feature-agnostic incremental engine invariants
// (edit batches, tree identity, position shifting, line endings, locator bounds, streaming).
// Feature-specific syntax transitions under edits belong in test/features/<feature>.test.ts.
import { describe, expect, it } from "vitest";
import { createParser } from "../packages/satorigear/src/index.ts";

const parser = createParser();
const footnoteParser = createParser({ features: { footnote: true } });
const mathParser = createParser({ features: { math: true } });
const streamParser = createParser({
  features: {
    footnote: true,
    frontmatter: true,
    math: true,
  },
});

describe("markdown document", () => {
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

  it("applies each edit at its offset in the original source", () => {
    const document = parser.createDocument("one two three\n");
    const update = document.edit([
      { start: 0, end: 3, text: "1" },
      { start: 8, end: 13, text: "3" },
    ]);

    expect(document.source).toBe("1 two 3\n");
    expect(update.changedSpan).toEqual({ start: 0, end: 7 });
    expect(document.tree).toEqual(parser.parse(document.source));
  });

  it("accepts an empty edit batch as a no-op", () => {
    const document = parser.createDocument("text\n");
    expect(document.edit([])).toEqual({ changedSpan: { start: 0, end: 0 } });
    expect(document.source).toBe("text\n");
  });

  it("rejects invalid edit batches without changing the document", () => {
    const document = parser.createDocument("abcdef");

    expect(() => document.edit([
      { start: 3, end: 5, text: "x" },
      { start: 1, end: 2, text: "y" },
    ])).toThrow("sorted");
    expect(() => document.edit([
      { start: 1, end: 4, text: "x" },
      { start: 3, end: 5, text: "y" },
    ])).toThrow("overlap");
    expect(() => document.edit([{ start: 0, end: 7, text: "" }])).toThrow("outside");
    expect(document.source).toBe("abcdef");
  });

  it("handles two insertions at the same offset inside a nested block quote", () => {
    const document = parser.createDocument("-1<.  \r\n>> ");
    document.edit([
      { start: 10, end: 10, text: "\n" },
      { start: 10, end: 10, text: "`" },
    ]);

    expect(document.tree).toEqual(parser.parse(document.source));
  });

  it("updates inline content across separate paragraphs", () => {
    const document = parser.createDocument("one *a*\n\ntwo **b**\n");
    document.edit([
      { start: 5, end: 6, text: "A" },
      { start: document.source.length, end: document.source.length, text: "\nthree [c](/c)\n\nfour `d`\n" },
    ]);

    expect(document.tree).toEqual(parser.parse(document.source));
    const start = document.source.indexOf("three");
    document.edit([{ start, end: start + 5, text: "THREE" }]);
    expect(document.tree).toEqual(parser.parse(document.source));
  });

  it("replaces the whole document with a quoted thematic break", () => {
    const document = parser.createDocument("paragraph\n");
    const source = "> ___\n";
    document.edit([{ start: 0, end: document.source.length, text: source }]);

    expect(document.tree.children).toMatchObject([
      { type: "blockquote", children: [{ type: "thematicBreak" }] },
    ]);
    expect(document.tree).toEqual(parser.parse(source));
  });

  it("updates the existing tree in place", () => {
    const document = parser.createDocument("first\n\nsecond\n");
    const tree = document.tree;
    const children = tree.children;
    const second = tree.children[1];

    document.edit([{ start: 0, end: 0, text: "heading\n\n" }]);

    expect(tree).toEqual(parser.parse(document.source));
    expect(tree.children).toBe(children);
    expect(tree.children[2]).toBe(second);
    expect(document.tree).toBe(tree);
  });

  it("retains a rescanned prefix block before the edited paragraph", () => {
    for (const prefix of ["first *paragraph*", "```js\nconst a = 1;\n```"]) {
      const document = parser.createDocument(`${prefix}\n\nlast paragraph\n`);
      const first = document.tree.children[0];
      const start = document.source.indexOf("last");
      document.edit([{ start, end: start + 4, text: "next" }]);
      expect(document.tree.children[0]).toBe(first);
      expect(document.tree).toEqual(parser.parse(document.source));
    }
  });

  it("keeps parsed fence nodes independent and shifts retained positions once", () => {
    for (const marker of ["```", "$$"]) {
      const source = `before\n\n${marker}\n  value\n${marker}\n`;
      const first = mathParser.parse(source);
      const snapshot = structuredClone(first);
      mathParser.parse(`${marker} other\nchanged\n${marker}`);
      expect(first).toEqual(snapshot);

      const document = mathParser.createDocument(source);
      const fence = document.tree.children[1];
      document.edit([{ start: 0, end: 0, text: "\n" }]);
      expect(document.tree.children[1]).toBe(fence);
      expect(fence.position?.start.line).toBe(4);
      expect(document.tree).toEqual(mathParser.parse(document.source));

      const opening = document.source.indexOf(marker);
      document.edit([{ start: opening, end: opening, text: " " }]);
      expect(document.tree).toEqual(mathParser.parse(document.source));
      expect(document.tree.children[1]).toMatchObject({ value: " value" });
    }
  });

  it("updates positions inside block quotes and footnotes after edits", () => {
    for (const ending of ["\n", "\r\n", "\r"]) {
      for (const lines of [
        ["> first **one**", ">", "> second **two**", ""],
        ["[^a]: first **one**", "", "    second **two**", ""],
      ]) {
        const document = footnoteParser.createDocument(lines.join(ending));
        const container = document.tree.children[0];
        document.edit([{ start: 0, end: 0, text: "lead" + ending + ending }]);
        expect(document.tree.children[1]).toBe(container);
        expect(document.tree).toEqual(footnoteParser.parse(document.source));

        const start = document.source.lastIndexOf("second");
        document.edit([{ start, end: start + 6, text: "longer body" }]);
        expect(document.tree).toEqual(footnoteParser.parse(document.source));
      }
    }
  });

  it("shifts retained lines between reference rebuilds after an equal-width edit", () => {
    const prefix = "intro words";
    const document = parser.createDocument([
      prefix,
      "  > before",
      "[k]",
      "  > middle",
      "[k]",
      "  > after",
    ].join("\r\n\r\n"));
    const retained = [1, 3, 5].map((index) => document.tree.children[index]);
    for (const text of ["[k]: /a\r\n  ", prefix]) {
      document.edit([{ start: 0, end: prefix.length, text }]);
      expect(document.tree).toEqual(parser.parse(document.source));
      for (const [index, node] of retained.entries()) {
        expect(document.tree.children[2 * index + 1]).toBe(node);
      }
    }
  });

  it("updates positions when edits join and split CRLF", () => {
    const joined = parser.createDocument("one\rrest\n\nlast\n");
    joined.edit([{ start: 4, end: 4, text: "\n" }]);
    expect(joined.tree).toEqual(parser.parse(joined.source));

    const split = parser.createDocument("one\r\n\r\ntwo\rthree\n\nfour\n");
    split.edit([{ start: 3, end: 5, text: "\r" }]);
    expect(split.tree).toEqual(parser.parse(split.source));
    split.edit([{ start: 0, end: 0, text: "\n" }]);
    expect(split.tree).toEqual(parser.parse(split.source));

    const boundary = parser.createDocument("\ra");
    boundary.edit([{ start: 1, end: 1, text: "\n" }]);
    expect(boundary.tree).toEqual(parser.parse(boundary.source));
    expect(boundary.tree.children[0].position?.start.line).toBe(2);
  });

  it.each([
    { name: "equal-length content", before: "item", after: "ITEM", omegaLine: 6 },
    { name: "inserted line ending", before: "lazy continuation\r\n", after: "lazy continuation\r\n\n", omegaLine: 7 },
    { name: "shortened line ending", before: "lazy continuation\r\n", after: "lazy continuation\r", omegaLine: 6 },
  ])("keeps later paragraphs positioned correctly after $name edits", ({ before, after, omegaLine }) => {
    const document = parser.createDocument("head\r\n\r\n> - \titem\r\n>   lazy continuation\r\n\r\nomega\r\n\r\ntail\r\n");
    const start = document.source.indexOf(before);
    document.edit([{ start, end: start + before.length, text: after }]);

    const tree = document.tree;
    const omegaOffset = document.source.indexOf("omega");
    const omega = tree.children.find((child) => child.position?.start.offset === omegaOffset);
    expect(tree).toEqual(parser.parse(document.source));
    expect(omega?.position?.start).toEqual({ line: omegaLine, column: 1, offset: omegaOffset });
  });

  it("locates a rebuilt block that starts at the preceding footnote's end", () => {
    const document = footnoteParser.createDocument("[^x]: note\n---\ntext");
    const end = document.source.length;
    document.edit([{ start: end, end, text: "!" }]);
    expect(document.tree).toEqual(footnoteParser.parse(document.source));
  });

  it("matches a full parse after each appended chunk", () => {
    const document = streamParser.createDocument("");
    const chunks = [
      "---\n",
      "title: stream\n",
      "---\n\n",
      "[target]",
      "\n\n[target]: /url",
      "\r",
      "\n\n[^note]",
      "\n\n[^note]: streamed",
      "\n\n$$\nx",
      "\n$$\n",
      "\n### repeated\n",
      "\nbody\n",
      "\n### repeated\n",
    ];

    for (const text of chunks) {
      const start = document.source.length;
      document.edit([{ start, end: start, text }]);
      expect(document.tree).toEqual(streamParser.parse(document.source));
    }
  });
});
