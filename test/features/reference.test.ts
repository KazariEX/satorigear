import { describe, expect, it } from "vitest";
import { createParser } from "../../packages/satorigear/src/index.ts";

const parser = createParser();

describe("reference", () => {
  it("resolves a forward reference across a code block", () => {
    const source = "[label][x]\n\n    code\n\n[x]: /url";
    const tree = parser.parse(source);
    expect(tree.children).toMatchObject([
      { type: "paragraph", children: [{ type: "linkReference", identifier: "x" }] },
      { type: "code", value: "code" },
      { type: "definition", identifier: "x" },
    ]);
    expect(parser.createDocument(source).tree).toEqual(tree);
  });

  it("resolves a full reference at the label limit", () => {
    for (const label of [
      "a".repeat(999),
      "🙂".repeat(999),
      "a".repeat(997) + "\\]",
      "a".repeat(995) + "\r\n\\]🙂",
    ]) {
      const source = `[text][${label}]\n\n[${label}]: /url`;
      expect(parser.parse(source).children).toMatchObject([
        { children: [{ type: "linkReference", referenceType: "full" }] },
        { type: "definition" },
      ]);
    }
  });

  it("checks the raw label length before definition lookup", () => {
    const long = "a" + " ".repeat(997) + "\\]";
    for (const reference of [`[text][${long}]`, `[${long}][]`]) {
      const source = `${reference}\n\n[a \\]]: /url`;
      expect(parser.parse(source).children[0]).toMatchObject({
        children: [{ type: "text", value: reference.replace("\\]", "]") }],
      });
    }
    expect(parser.parse(`[${long}]: /url`).children[0].type).toBe("paragraph");
  });

  it("retains nonbreaking spaces at reference label boundaries", () => {
    const source = "[tag] and [tag\u00a0]\n\n[tag\u00a0]: /url";
    expect(parser.parse(source).children).toMatchObject([
      {
        type: "paragraph",
        children: [
          { type: "text", value: "[tag] and " },
          { type: "linkReference", identifier: "tag\u00a0", label: "tag\u00a0", referenceType: "shortcut" },
        ],
      },
      { type: "definition", identifier: "tag\u00a0", url: "/url" },
    ]);
  });

  it("excludes blockquote prefixes from a multiline definition label", () => {
    const source = "> [First\r\n> Second]: /url\r\n\r\n[first second]";
    const tree = parser.parse(source);
    expect(tree.children).toMatchObject([
      { type: "blockquote", children: [{ type: "definition", label: "First\r\nSecond", identifier: "first second" }] },
      { type: "paragraph", children: [{ type: "linkReference", identifier: "first second" }] },
    ]);
    expect(parser.createDocument(source).tree).toEqual(tree);
  });

  it("reads continuation lines in definition titles", () => {
    expect(parser.parse("[x]: u \"first\r\n    &amp; second\"").children[0]).toMatchObject({
      type: "definition",
      url: "u",
      title: "first\r\n& second",
    });
  });

  it("resolves an earlier reference when its definition is added", () => {
    const document = parser.createDocument("[label]\n");
    expect(document.tree.children[0]).toMatchObject({
      type: "paragraph",
      children: [{ type: "text", value: "[label]" }],
    });

    document.edit([{ start: document.source.length, end: document.source.length, text: "\n[label]: /url\n" }]);
    expect(document.tree.children[0]).toMatchObject({
      type: "paragraph",
      children: [{ type: "linkReference", identifier: "label" }],
    });
  });

  it("reassociates adjacent references when a definition becomes available", () => {
    const document = parser.createDocument("[foo][bar][baz]\n\n[baz]: /baz\n");
    document.edit([{
      start: document.source.length,
      end: document.source.length,
      text: "\n[bar]: /bar\n",
    }]);

    expect(document.tree).toEqual(parser.parse(document.source));
  });

  it("rebuilds a rescanned prefix block when a later definition resolves its reference", () => {
    const document = parser.createDocument("[label]\n\nlast paragraph\n");
    const start = document.source.indexOf("last");
    document.edit([{ start, end: start + 14, text: "[label]: /url" }]);
    expect(document.tree).toEqual(parser.parse(document.source));
    document.edit([{ start, end: start + 13, text: "last paragraph" }]);
    expect(document.tree).toEqual(parser.parse(document.source));
  });

  it("keeps a reference until its last definition is removed", () => {
    const document = parser.createDocument("[label]\n\nseparator\n\n[label]: /first\n\n[label]: /second\n");
    const referenceBlock = document.tree.children[0];

    const firstColon = document.source.indexOf(":");
    document.edit([{ start: firstColon, end: firstColon + 1, text: "" }]);
    expect(document.tree.children[0]).toBe(referenceBlock);

    const lastColon = document.source.lastIndexOf(":");
    document.edit([{ start: lastColon, end: lastColon + 1, text: "" }]);
    expect(document.tree.children[0]).toMatchObject({
      type: "paragraph",
      children: [{ type: "text", value: "[label]" }],
    });
    expect(document.tree).toEqual(parser.parse(document.source));
  });

  it("recognizes a multiline definition when its label is closed", () => {
    const document = parser.createDocument("[a\n# b\nx");
    document.edit([{
      start: document.source.length,
      end: document.source.length,
      text: "]: /u",
    }]);

    expect(document.tree).toEqual(parser.parse(document.source));
    expect(document.tree.children[0]).toMatchObject({ type: "definition", identifier: "a # b x" });
  });

  it("updates a multiline definition title when its closing quote is added", () => {
    const document = parser.createDocument("[a]: /u\n\"title\n# heading\nx");
    document.edit([{
      start: document.source.length,
      end: document.source.length,
      text: "\"",
    }]);

    expect(document.tree).toEqual(parser.parse(document.source));
    expect(document.tree.children[0]).toMatchObject({ type: "definition", title: "title\n# heading\nx" });
  });
});
