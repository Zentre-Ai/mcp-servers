import { expect, test } from "vitest";
import { plainBody } from "../src/utils/text.js";
const render = (content: string) => plainBody.parse({ contentType: "html", content });
test("inline formatting preserves amounts and words", () => {
  expect(render("Price $1<b>00</b>0, hel<i>lo</i>")).toBe("Price $1000, hello");
});
test("blocks, breaks and table cells retain boundaries", () => {
  expect(
    render(
      "<h1>One</h1><div>Two<br>Three</div><p>Four</p><ul><li>A</li><li>B</li></ul><table><tr><th>X</th><td>Y</td></tr><tr><td>1</td><td>2</td></tr></table>"
    )
  ).toBe("One\nTwo\nThree\nFour\nA\nB\nX\tY\n1\t2");
});
test("web destinations follow the link label; script URLs and scripts are ignored", () => {
  expect(
    render(
      '<a href="https://example.com">read <b>this</b></a> <a href="javascript:void(0)">invalid</a><script>hidden</script>'
    )
  ).toBe("read this (https://example.com) invalid");
});
test.each([
  ["10<sup>6</sup> units", "10^6 units"],
  ["H<sub>2</sub>O", "H_2O"],
  ['10<span style="vertical-align:super">6</span> units', "10^6 units"],
  ["<table><tr><th>Name</th><th>Q1</th></tr><tr><td></td><td>7</td></tr></table>", "Name\tQ1\n\t7"],
  ["<pre>one\ntwo</pre>", "one\ntwo"],
  ['<img alt="🙂">', "🙂"],
  ['<emoji alt="🙂"></emoji>', "🙂"],
  ['<img src="omitted">', ""],
  ['<a href="https://example.com">https://example.com</a>', "https://example.com"],
])("renders %s", (html, expected) => expect(render(html)).toBe(expected));
test("preserves math fields, trailing baseline digits and leading empty cells", () => {
  expect(render("<math><mfrac> <mn>1</mn> <mn>2</mn></mfrac></math>")).toBe("1/2");
  expect(render("10<sup>6</sup>2")).toBe("10^6 2");
  expect(render("<table><tr><td></td><td>7</td></tr></table>")).toBe("\t7");
});
const half = "<mfrac><mn>1</mn><mn>2</mn></mfrac>";
const power = "<msup><mn>10</mn><mn>6</mn></msup>";
test.each([
  [`3<math>${half}</math> hours`, "3 1/2 hours"],
  [`3<math>${half}</math>`, "3 1/2"],
  [`<math>${half}${power}</math>`, "1/2 10^6"],
  [`<math>${power}</math>2`, "10^6 2"],
  [`<math><mfrac><mrow><mn>1</mn><mo>+</mo><mn>2</mn></mrow><mn>3</mn></mfrac></math>`, "(1+2)/3"],
  ["<math><msubsup><mi>x</mi><mn>1</mn><mn>2</mn></msubsup></math>", "x_1^2"],
  ["<math><msup><mi>x+y</mi><mi>a b</mi></msup></math>", "(x+y)^(a b)"],
  ["a<sup></sup>b", "ab"],
  ["10<sup>1+2</sup>", "10^(1+2)"],
])("keeps operand boundaries in %s", (html, expected) => expect(render(html)).toBe(expected));
