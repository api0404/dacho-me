import assert from "node:assert/strict";
import test from "node:test";
import { SafeHtml, html, renderHtml } from "../src/shared/html.ts";

test("template values are escaped unless they are markup", () => {
  const name = `<img src=x onerror="alert(1)">'&`;
  assert.equal(
    String(html`<a title="${name}">${name}</a>`),
    `<a title="&lt;img src=x onerror=&quot;alert(1)&quot;&gt;&#39;&amp;">&lt;img src=x onerror=&quot;alert(1)&quot;&gt;&#39;&amp;</a>`,
  );
  assert.equal(
    String(html`<ul>${[1, "<b>"].map((item) => html`<li>${item}</li>`)}</ul>`),
    "<ul><li>1</li><li>&lt;b&gt;</li></ul>",
  );
  assert.equal(String(html`${null}${undefined}${false}${0}${""}`), "0");
  assert.equal(String(html`${[name, new SafeHtml("<hr>")]}`).endsWith("&amp;<hr>"), true);
  // A look-alike object is not trusted.
  assert.throws(() => String(html`${{ toString: () => "<b>" }}`));
});

test("rendering accepts markup only", () => {
  const element = { innerHTML: "" };
  renderHtml(element, [html`<i>a</i>`, html`<i>b</i>`]);
  assert.equal(element.innerHTML, "<i>a</i><i>b</i>");
  renderHtml(element, "<b>");
  assert.equal(element.innerHTML, "&lt;b&gt;");
});
