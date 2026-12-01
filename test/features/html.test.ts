import { describe, expect, it } from "vitest";
import { createParser } from "../../packages/satorigear/src/index.ts";

const parser = createParser();

describe("html", () => {
  it("keeps an unfinished inline comment as text", () => {
    const document = parser.createDocument("before <!-- *draft*");
    expect(document.tree).toEqual(parser.parse(document.source));
    expect(document.tree.children[0]).toMatchObject({
      children: [
        { type: "text", value: "before <!-- " },
        { type: "emphasis", children: [{ type: "text", value: "draft" }] },
      ],
    });

    const end = document.source.length;
    document.edit([{ start: end, end, text: " -->" }]);
    expect(document.tree).toEqual(parser.parse(document.source));
    expect(document.tree.children[0]).toMatchObject({
      children: [{ type: "text", value: "before " }, { type: "html", value: "<!-- *draft* -->" }],
    });

    for (const [source, children] of [
      ["before <!--@a.example>", [{ type: "text", value: "before <!--@a.example>" }]],
      ["before <!--@a.example> tail -->", [{ type: "text", value: "before " }, { type: "html", value: "<!--@a.example> tail -->" }]],
    ] as const) {
      expect(parser.parse(source).children[0]).toMatchObject({ children });
    }
  });

  it("closes an HTML block when its end tag is appended", () => {
    const document = parser.createDocument("<script>\nvalue\n");
    expect(document.tree.children[0]).toMatchObject({
      type: "html",
      value: "<script>\nvalue\n",
    });

    document.edit([{
      start: document.source.length,
      end: document.source.length,
      text: "</script>\n",
    }]);
    expect(document.tree).toEqual(parser.parse(document.source));
    expect(document.tree.children[0]).toMatchObject({
      type: "html",
      value: "<script>\nvalue\n</script>",
    });
  });
});
