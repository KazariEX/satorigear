import { describe, expect, it } from "vitest";
import { createParser } from "../../packages/satorigear/src/index.ts";

const parser = createParser({ features: { cjk: true } });
const strikethroughParser = createParser({ features: { cjk: true, strikethrough: true } });
const colonParser = createParser({ features: { component: true, emoji: true } });
const defaultParser = createParser();

describe("cjk", () => {
  it("supports emphasis and strong delimiters adjacent to CJK characters and punctuation", () => {
    expect(parser.parse("これは**私のやりたかったこと。**だからするの。").children[0]).toMatchObject({
      type: "paragraph",
      children: [
        { type: "text", value: "これは" },
        { type: "strong", children: [{ type: "text", value: "私のやりたかったこと。" }] },
        { type: "text", value: "だからするの。" },
      ],
    });

    for (const source of [
      "太郎は**「こんにちわ」**といった",
      "**C#**や**F#**は**「.NET」**というプラットフォーム上で動作します。",
      "税込**¥10,000**で入手できます。",
      "・**㋐**:選択肢１つ目",
      "**[製品ほげ](./product-foo)**と**[製品ふが](./product-bar)**をお試しください",
      "先頭の**`コード`も注意。**",
    ]) {
      const children = parser.parse(source).children[0];
      expect(children).toMatchObject({
        type: "paragraph",
        children: expect.arrayContaining([expect.objectContaining({ type: "strong" })]),
      });
    }
  });

  it("supports Korean Hangul syllables and Jamo around emphasis", () => {
    expect(parser.parse("**스크립트(script)**라고").children[0]).toMatchObject({
      children: [
        { type: "strong", children: [{ type: "text", value: "스크립트(script)" }] },
        { type: "text", value: "라고" },
      ],
    });
    expect(parser.parse("ᅡ**(a)**").children[0]).toMatchObject({
      children: [
        { type: "text", value: "ᅡ" },
        { type: "strong", children: [{ type: "text", value: "(a)" }] },
      ],
    });
    expect(parser.parse("**(k)**ᄏ").children[0]).toMatchObject({
      children: [
        { type: "strong", children: [{ type: "text", value: "(k)" }] },
        { type: "text", value: "ᄏ" },
      ],
    });
  });

  it("recognizes non-BMP CJK characters at emphasis boundaries", () => {
    expect(parser.parse("𰻞𰻞**(ビャンビャン)**麺").children[0]).toMatchObject({
      children: [
        { type: "text", value: "𰻞𰻞" },
        { type: "strong", children: [{ type: "text", value: "(ビャンビャン)" }] },
        { type: "text", value: "麺" },
      ],
    });
    expect(parser.parse("あ𛀙**(か)**よろし").children[0]).toMatchObject({
      children: [
        { type: "text", value: "あ𛀙" },
        { type: "strong", children: [{ type: "text", value: "(か)" }] },
        { type: "text", value: "よろし" },
      ],
    });
  });

  it("handles ideographic and standardized variation selectors", () => {
    expect(parser.parse("葛󠄀**(こちらが正式表記)**城市").children[0]).toMatchObject({
      children: [
        { type: "text", value: "葛󠄀" },
        { type: "strong", children: [{ type: "text", value: "(こちらが正式表記)" }] },
        { type: "text", value: "城市" },
      ],
    });
    expect(parser.parse("大塚︀**(U+585A U+FE00)**").children[0]).toMatchObject({
      children: [
        { type: "text", value: "大塚︀" },
        { type: "strong", children: [{ type: "text", value: "(U+585A U+FE00)" }] },
      ],
    });
    expect(parser.parse("〽︎**(庵点)**は、").children[0]).toMatchObject({
      children: [
        { type: "text", value: "〽︎" },
        { type: "strong", children: [{ type: "text", value: "(庵点)" }] },
        { type: "text", value: "は、" },
      ],
    });
    expect(parser.parse("**“︁Git”︁**Hub").children[0]).toMatchObject({
      children: [
        { type: "strong", children: [{ type: "text", value: "“︁Git”︁" }] },
        { type: "text", value: "Hub" },
      ],
    });
    expect(parser.parse("a**“Git”**b").children[0]).toMatchObject({
      children: [{ type: "text", value: "a**“Git”**b" }],
    });
  });

  it("treats CJK symbols as CJK while rejecting emoji presentation and non-CJK punctuation", () => {
    for (const ch of ["〰", "〽", "🈂", "🈷", "㊗", "㊙"]) {
      expect(parser.parse(`a**${ch}**a`).children[0]).toMatchObject({
        children: [
          { type: "text", value: "a" },
          { type: "strong", children: [{ type: "text", value: ch }] },
          { type: "text", value: "a" },
        ],
      });
    }
    for (const source of [
      "a**😀**a",
      "a**☕**a",
      "a**a«**a",
      "a**»a**a",
      "a**a∇**a",
      "a**∇a**a",
      "a**a𝜵**a",
      "a**𝜵a**a",
      "a**𐬻a**a",
      "a**a𐬻**a",
    ]) {
      expect(parser.parse(source).children[0]).toMatchObject({
        children: [{ type: "text", value: source }],
      });
    }
  });

  it("allows underscore delimiters next to CJK punctuation while keeping intraword literal", () => {
    expect(parser.parse("__注意__：注意事項").children[0]).toMatchObject({
      children: [
        { type: "strong", children: [{ type: "text", value: "注意" }] },
        { type: "text", value: "：注意事項" },
      ],
    });
    expect(parser.parse("正體字。︁__Hong Kong and Taiwan.__").children[0]).toMatchObject({
      children: [
        { type: "text", value: "正體字。︁" },
        { type: "strong", children: [{ type: "text", value: "Hong Kong and Taiwan." }] },
      ],
    });
    expect(parser.parse("“︁Git”︁__Hub__").children[0]).toMatchObject({
      children: [
        { type: "text", value: "“︁Git”︁" },
        { type: "strong", children: [{ type: "text", value: "Hub" }] },
      ],
    });
    expect(parser.parse("中_文_字").children[0]).toMatchObject({
      children: [{ type: "text", value: "中_文_字" }],
    });
  });

  it("composes with GFM strikethrough without relaxing non-CJK delimiters", () => {
    for (const [source, expected] of [
      ["a~~a()~~あ", [
        { type: "text", value: "a" },
        { type: "delete", children: [{ type: "text", value: "a()" }] },
        { type: "text", value: "あ" },
      ]],
      ["あ~~()a~~a", [
        { type: "text", value: "あ" },
        { type: "delete", children: [{ type: "text", value: "()a" }] },
        { type: "text", value: "a" },
      ]],
      ["葛󠄀~~()a~~a", [
        { type: "text", value: "葛󠄀" },
        { type: "delete", children: [{ type: "text", value: "()a" }] },
        { type: "text", value: "a" },
      ]],
      ["~~日本語。︀~~English.", [
        { type: "delete", children: [{ type: "text", value: "日本語。︀" }] },
        { type: "text", value: "English." },
      ]],
      ["~~“︁a”︁~~a", [
        { type: "delete", children: [{ type: "text", value: "“︁a”︁" }] },
        { type: "text", value: "a" },
      ]],
    ] as const) {
      expect(strikethroughParser.parse(source).children[0]).toMatchObject({ children: expected });
    }
    expect(strikethroughParser.parse("a~~()a~~a").children[0]).toMatchObject({
      children: [{ type: "text", value: "a~~()a~~a" }],
    });
  });

  it("applies CJK-friendly inline colon boundaries to emoji and component triggers", () => {
    expect(colonParser.parse("葛󠄀:smile: 大塚︀:smile: 🈂:smile: 　:smile:").children[0]).toMatchObject({
      children: [
        { type: "text", value: "葛󠄀" },
        { type: "emoji", value: ":smile:" },
        { type: "text", value: " 大塚︀" },
        { type: "emoji", value: ":smile:" },
        { type: "text", value: " 🈂" },
        { type: "emoji", value: ":smile:" },
        { type: "text", value: " 　" },
        { type: "emoji", value: ":smile:" },
      ],
    });
    expect(colonParser.parse("葛󠄀:Icon 大塚︀:Icon ㋐:Icon").children[0]).toMatchObject({
      children: [
        { type: "text", value: "葛󠄀" },
        { type: "inlineComponent", name: "icon" },
        { type: "text", value: " 大塚︀" },
        { type: "inlineComponent", name: "icon" },
        { type: "text", value: " ㋐" },
        { type: "inlineComponent", name: "icon" },
      ],
    });
    for (const source of ["☕:smile:", "〰️:smile:", "$:smile:"]) {
      expect(colonParser.parse(source).children[0]).toMatchObject({
        children: [{ type: "text", value: source }],
      });
    }
  });

  it("leaves strict CommonMark delimiters unchanged by default", () => {
    const source = "**「中文」**测试";
    expect(defaultParser.parse(source).children[0]).toMatchObject({
      children: [{ type: "text", value: source }],
    });
  });

  it("keeps full and incremental CJK parsing equivalent across edits", () => {
    const document = parser.createDocument("x**(test)**文\n");
    expect(document.tree).toEqual(parser.parse(document.source));
    expect(document.tree.children[0]).toMatchObject({
      children: [{ type: "text", value: "x**(test)**文" }],
    });

    document.edit([{ start: 0, end: 1, text: "葛󠄀" }]);
    expect(document.tree).toEqual(parser.parse(document.source));
    expect(document.tree.children[0]).toMatchObject({
      children: [
        { type: "text", value: "葛󠄀" },
        { type: "strong", children: [{ type: "text", value: "(test)" }] },
        { type: "text", value: "文" },
      ],
    });

    const ivs = document.source.indexOf("\u{E0100}");
    document.edit([{ start: ivs, end: ivs + 2, text: "\uFE00" }]);
    expect(document.tree).toEqual(parser.parse(document.source));
    expect(document.tree.children[0]).toMatchObject({
      children: [
        { type: "text", value: "葛\uFE00" },
        { type: "strong", children: [{ type: "text", value: "(test)" }] },
        { type: "text", value: "文" },
      ],
    });
  });
});
