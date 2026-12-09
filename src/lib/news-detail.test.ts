import assert from "node:assert/strict";
import { test } from "node:test";
import { longerNewsSource, storyCore } from "@/lib/news-detail";
import { restoreSourceCredit } from "@/lib/banter";

const loans = {
  title: "B.C. student loans to begin flowing after accidental freeze",
  summary:
    "Finance Minister Peter Milobar had said last Thursday that loan payments to students at public post-secondary schools were inadvertently stopped after he initially had said public schools would not be affected by a crackdown on private online and online hybrid schools.",
};

test("longer news source adds real detail from the item before the credit", () => {
  const desk = "B.C. student loans to begin flowing after accidental freeze. That's from CBC. It's 8:13 in the evening in Kelowna. Okanagan Radio.";
  const longer = longerNewsSource(desk, [loans]);
  assert.match(longer, /Finance Minister Peter Milobar had said last Thursday/);
  assert.ok(longer.indexOf("Milobar") < longer.indexOf("That's from CBC"));
  assert.ok(longer.split(/\s+/).length > desk.split(/\s+/).length);
});

test("no detail leaves the desk line alone", () => {
  const desk = "Something happened. That's from CBC.";
  assert.equal(longerNewsSource(desk, [{ title: "Something happened", summary: "" }]), desk);
});

test("story core drops framing", () => {
  assert.equal(storyCore("That was Connector Run. It's 9:28 in the morning in Kelowna. Okanagan Radio."), "");
});

test("missing outlet credit is restored in code", () => {
  const turns = [
    { speaker: "cohost" as const, text: "Student loans are flowing again." },
    { speaker: "host" as const, text: "Good to hear." },
  ];
  const out = restoreSourceCredit(turns, "B.C. student loans to begin flowing after accidental freeze. That's according to CBC. Okanagan Radio.");
  assert.match(out[1]!.text, /That's according to CBC\.$/);
  const kept = restoreSourceCredit([{ speaker: "host" as const, text: "CBC says loans are flowing." }], "x. That's from CBC.");
  assert.equal(kept[0]!.text, "CBC says loans are flowing.");
});
