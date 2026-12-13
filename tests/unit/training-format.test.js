import assert from "node:assert/strict";
import { test } from "node:test";
import { parseTraining, serializeTraining } from "../../extension/storage/training-format.js";

test("version 1 and browser training migrate without layout metadata or duplicate answers", () => {
  const previous = { version: 1, fields: {
    '["textarea","team"]': { type: "textarea", question: "team", answers: [
      { value: "Platform", context: { name: "old" }, posting: "test", confirmedAt: 1 },
      { value: "Platform", context: {} }, { value: "Infrastructure", context: {} }
    ] },
    '["multi","tools"]': { type: "multi", question: "tools", answers: [{ value: ["A", "B"], context: {} }] },
    '["text","office"]': { type: "text", question: "office", answers: [] }
  } };
  const migrated = serializeTraining(parseTraining(JSON.stringify(previous)));
  assert.deepEqual(JSON.parse(migrated), { version: 3, questions: {
    team: { textarea: ["Platform", "Infrastructure"] },
    tools: { multi: [["A", "B"]] },
    office: { text: [] }
  } });
  assert.equal(serializeTraining(parseTraining(JSON.stringify(previous.fields), true)), migrated);
  assert.equal(serializeTraining(parseTraining(migrated)), migrated);
});

test("version 2 rows group by question, then type, keeping distinct answers and whole checkbox sets", () => {
  const previous = { version: 2, fields: [
    { question: "What is your gender? *", type: "radio", value: "Male" },
    { question: "what is your gender", type: "text", value: "Male" },
    { question: "What is your gender?", type: "radio", value: "Man" },
    { question: "What is your gender?", type: "radio", value: "Male" },
    { question: "What is your gender?", type: "custom", value: null },
    { question: "Locations", type: "multi", value: ["Seattle", "London"] },
    { question: "Locations", type: "multi", value: ["London", "Seattle"] },
    { question: "Locations", type: "multi", value: ["Atlanta"] }
  ] };
  const migrated = serializeTraining(parseTraining(JSON.stringify(previous)));
  assert.deepEqual(JSON.parse(migrated), { version: 3, questions: {
    "what is your gender": { radio: ["Male", "Man"], text: ["Male"], custom: [] },
    locations: { multi: [["Seattle", "London"], ["Atlanta"]] }
  } });
  assert.equal(serializeTraining(parseTraining(migrated)), migrated);
});

test("old select and DOM select-one answers share one list, with multiselect sets kept separate", () => {
  const data = { version: 3, questions: {
    team: { select: ["Support"], "select-one": ["Operations", "Support"], "select-multiple": [["Support", "QA"]] }
  } };
  const questions = parseTraining(JSON.stringify(data));
  assert.deepEqual(JSON.parse(serializeTraining(questions)).questions.team,
    { "select-one": ["Support", "Operations"], "select-multiple": [["Support", "QA"]] });
});

test("reject malformed nested values and handle special question keys as data", () => {
  for (const questions of [[], { team: "text" }, { team: { radio: "Yes" } }, { team: { text: [{}] } }]) {
    assert.throws(() => parseTraining(JSON.stringify({ version: 3, questions })), /training JSON/);
  }
  const parsed = parseTraining('{"version":3,"questions":{"__proto__":{"text":["sample"]},"constructor":{"radio":[]}}}');
  assert.deepEqual(parsed["__proto__"].text, ["sample"]);
  assert.deepEqual(parsed.constructor.radio, []);
  assert.equal(Object.prototype.text, undefined);
});
