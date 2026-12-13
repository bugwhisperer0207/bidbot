import assert from "node:assert/strict";
import { test } from "node:test";
import { suggestAnswers } from "../../extension/ai/suggestions.js";

test("the cloud model only receives field descriptions and approved experience, and only proposes compatible answers", async t => {
  t.mock.method(globalThis, "fetch", async (url, request) => {
    assert.equal(url, "https://api.openai.com/v1/responses");
    const payload = JSON.parse(request.body);
    const input = JSON.parse(payload.input);
    assert.equal(payload.store, false);
    assert.equal(request.redirect, "error");
    assert.deepEqual(input.profileFields, ["email", "city"]);
    assert.deepEqual(input.fields.map(field => field.name), ["municipality", "experience"]);
    assert.ok(!request.body.includes("private@example.test"));
    assert.deepEqual(input.evidence, [{ skill: "ETL", text: "I built an ETL pipeline." }]);
    return new Response(JSON.stringify({ output: [{ content: [{ type: "output_text", text: JSON.stringify({ answers: [
      { index: 0, profileField: "city", draft: "", evidence: [] },
      { index: 1, profileField: "", draft: "I built an ETL pipeline.", evidence: [0] },
      { index: 2, profileField: "", draft: "Yes", evidence: [0] }
    ] }) }] }] }));
  });
  const previous = globalThis.chrome;
  globalThis.chrome = { permissions: { contains: async () => true } };
  t.after(() => { if (previous === undefined) delete globalThis.chrome; else globalThis.chrome = previous; });
  const profile = { email: "private@example.test", city: "Atlanta", evidence: [{ skill: "ETL", text: "I built an ETL pipeline." }] };
  const questions = [
    { key: "city", label: "municipality", suggestible: true, options: ["Seattle"],
      field: { name: "municipality", tag: "select", kind: "select", label: "", options: [{ label: "Seattle" }] } },
    { key: "experience", label: "Describe your experience", suggestible: true, options: [],
      field: { name: "experience", tag: "textarea", kind: "textarea", label: "Describe your experience" } },
    { key: "visa", label: "Do you need visa sponsorship?", suggestible: true, options: ["Yes", "No"],
      field: { label: "Do you need visa sponsorship?", name: "visa", kind: "select" } }
  ];
  assert.deepEqual(await suggestAnswers(questions, profile, { apiKey: "test-key", model: "test-model" }),
    [["experience", { value: "I built an ETL pipeline.", topics: ["ETL"] }]]);
});
