import test from "node:test";
import assert from "node:assert/strict";
import { buildLessonSkeletons } from "../src/lesson-board.js";

function build(layout: string, sections: Array<Record<string, unknown>>, extra: Record<string, unknown> = {}) {
  return buildLessonSkeletons({ title: "A visual lesson", layout, sections, ...extra });
}

test("rejects missing titles and lessons with fewer than two usable cards", () => {
  assert.deepEqual(
    buildLessonSkeletons({ layout: "sequence", sections: [{ heading: "Only one" }] }),
    { error: "A clear lesson title is required." }
  );
  assert.deepEqual(
    build("sequence", [{ heading: "Only one" }]),
    { error: "A teaching visual needs at least two sections with headings." }
  );
});

test("sequence layout creates a titled, connected lesson with a takeaway", () => {
  const result = build("sequence", [
    { id: "a", heading: "Input", detail: "Collect examples.", kind: "concept" },
    { id: "b", heading: "Process", detail: "Find patterns.", kind: "step" },
    { id: "c", heading: "Output", detail: "Make a prediction.", kind: "result" }
  ], { subtitle: "From examples to predictions", takeaway: "A model learns patterns from examples." });

  assert.ok("elements" in result);
  if (!("elements" in result)) return;
  assert.equal(result.sectionCount, 3);
  assert.equal(result.layout, "sequence");
  assert.equal(result.elements.filter((item) => item.type === "rectangle").length, 4);
  assert.equal(result.elements.filter((item) => item.type === "arrow").length, 2);
  assert.equal(result.elements.filter((item) => item.type === "text").length, 2);
  const cards = result.elements.filter((item) => item.type === "rectangle");
  assert.ok(cards[0].x < cards[1].x && cards[1].x < cards[2].x);
});

test("comparison layout creates separate panels without implying a sequence", () => {
  const result = build("comparison", [
    { id: "a", heading: "Solar", detail: "Uses sunlight." },
    { id: "b", heading: "Wind", detail: "Uses moving air." }
  ]);
  assert.ok("elements" in result);
  if (!("elements" in result)) return;
  assert.equal(result.elements.filter((item) => item.type === "arrow").length, 0);
  const cards = result.elements.filter((item) => item.type === "rectangle");
  assert.notEqual(cards[0].x, cards[1].x);
});

test("concept map connects the main idea to supporting ideas", () => {
  const result = build("concept_map", [
    { id: "main", heading: "Ecosystem" },
    { id: "plants", heading: "Producers" },
    { id: "animals", heading: "Consumers" },
    { id: "fungi", heading: "Decomposers" }
  ]);
  assert.ok("elements" in result);
  if (!("elements" in result)) return;
  assert.equal(result.elements.filter((item) => item.type === "arrow").length, 3);
});

test("worked example arranges steps vertically and links them in order", () => {
  const result = build("worked_example", [
    { id: "one", heading: "Start", detail: "2x + 3 = 11" },
    { id: "two", heading: "Subtract", detail: "2x = 8" },
    { id: "three", heading: "Divide", detail: "x = 4" }
  ]);
  assert.ok("elements" in result);
  if (!("elements" in result)) return;
  const cards = result.elements.filter((item) => item.type === "rectangle");
  assert.ok(cards[0].y < cards[1].y && cards[1].y < cards[2].y);
  assert.equal(result.elements.filter((item) => item.type === "arrow").length, 2);
});

test("limits generated content and ignores invalid or unknown connections", () => {
  const sections = Array.from({ length: 10 }, (_, index) => ({ id: "s" + index, heading: "Section " + index }));
  const result = build("comparison", sections, {
    connections: [{ from: "missing", to: "s1" }, { from: "s0", to: "s1", label: "related" }]
  });
  assert.ok("elements" in result);
  if (!("elements" in result)) return;
  assert.equal(result.sectionCount, 8);
  assert.equal(result.elements.filter((item) => item.type === "rectangle").length, 8);
  assert.equal(result.elements.filter((item) => item.type === "arrow").length, 1);
});
