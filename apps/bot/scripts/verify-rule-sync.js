const assert = require("node:assert/strict");
const { parseRegulations } = require("../systems/ruleSync");

const text = (value) => [{ type: "text", text: value, styles: {} }];
const heading = (level, value) => ({
  type: "heading",
  props: { level },
  content: text(value),
  children: [],
});
const paragraph = (content) => ({ type: "paragraph", props: {}, content, children: [] });

function nextPage(blocks) {
  const payload = `5:["$","main",null,{"initialContent":${JSON.stringify(blocks)},"x":[1]}]`;
  const middle = Math.floor(payload.length / 2);
  // Next.js splits the payload over several script tags.
  const chunks = [payload.slice(0, middle), payload.slice(middle)];
  return (
    `<h1>Discord Regulations</h1><p>Last updated: <time>December 1, 2025</time></p>` +
    `<script>(self.__next_f=self.__next_f||[]).push([0])</script>` +
    chunks
      .map((chunk) => `<script>self.__next_f.push(${JSON.stringify([1, chunk])})</script>`)
      .join("")
  );
}

const current = parseRegulations(
  nextPage([
    heading(2, "Links"),
    paragraph(text("Not a rule")),
    heading(2, "Section 1 — General Cheating"),
    heading(3, "1.1 Paper Sharing"),
    paragraph([
      ...text('No "leaks" [at all] \\ see '),
      { type: "link", href: "https://example.com", content: text("this page") },
    ]),
    paragraph(text("Second paragraph.")),
    heading(3, "1.2 Paper Rumours"),
    paragraph(text("No rumours.")),
    heading(2, "Section 2 — Language"),
    heading(3, "2.1 Hate Speech"),
    paragraph(text("None.")),
  ]),
);
assert.equal(current.lastUpdatedLabel, "December 1, 2025");
assert.deepEqual(current.sections, {
  1: { title: "General Cheating", ruleIds: ["1.1", "1.2"] },
  2: { title: "Language", ruleIds: ["2.1"] },
});
assert.deepEqual(current.rules["1.1"], {
  id: "1.1",
  section: "1",
  title: "Paper Sharing",
  body: 'No "leaks" [at all] \\ see this page\nSecond paragraph.',
});

const legacy = parseRegulations(
  `<section id="section1"><h2>Section 1 — General Cheating</h2><h3>1.1 Paper Sharing</h3><p>No leaks.</p></section>`,
);
assert.equal(legacy.rules["1.1"].body, "No leaks.");
assert.deepEqual(legacy.sections["1"].ruleIds, ["1.1"]);

assert.deepEqual(parseRegulations("<p>Unrelated</p>").rules, {});

console.log("✅ Rule sync verified");
