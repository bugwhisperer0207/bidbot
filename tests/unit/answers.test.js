import assert from "node:assert/strict";
import { test } from "node:test";
import "../../extension/autofill/answers.js";

const { findTrainedField, resolve, trainedAnswer } = globalThis.bidbotAnswers;
const question = (label, options, kind = "select") => ({ label, options, kind, key: "question" });
const profile = { salary: "120000" };

test("contact metadata is used without treating question IDs or generic tags as answers", () => {
  const candidate = { firstName: "Ada", lastName: "Example", email: "ada@example.test", country: "United States",
    city: "Atlanta", region: "Georgia", regionCode: "GA" };
  assert.equal(resolve({ ...question("", [], "text"), id: "first_name", autocomplete: "given-name" }, candidate, {}).value, "Ada");
  assert.equal(resolve({ ...question("", [], "text"), name: "applicant[lastName]" }, candidate, {}).value, "Example");
  assert.equal(resolve({ ...question("", [], "text"), id: "preferred_name" }, candidate, {}).value, undefined);
  assert.ok(resolve({ ...question("What is your supervisor's email?", [], "text"), id: "email" }, candidate, {}).reason);
  assert.equal(resolve({ ...question("Attach", [], "file"), id: "resume" }, candidate, {}).resume, true);
  assert.ok(resolve({ ...question("Attach", [], "file"), id: "cover_letter" }, candidate, {}).reason);
  assert.equal(resolve(question("Location (City)", ["Atlanta, Texas, United States", "Atlanta, Georgia, United States"], "custom"),
    candidate, {}).value, "Atlanta, Georgia, United States");
  assert.ok(resolve(question("Do you have seven years of data engineering experience?", ["Yes", "No"], "custom"), candidate, {}).reason);
});

test("dropdown values are interpreted only after matching the question", () => {
  assert.deepEqual(resolve(question("Desired annual salary (USD)", ["100000", "120000"]), profile, {}), {
    value: "120000"
  });
  assert.ok(resolve(question("What is the expected level of competition?", ["100000", "120000"]), profile, {}).reason);
  assert.ok(resolve(question("Desired annual total compensation (USD)", ["120000"]), profile, {}).reason);
  assert.ok(resolve(question("Desired salary", ["120000"]), profile, {}).reason);
  assert.ok(resolve(question("Desired annual salary (CAD)", ["120000"]), { ...profile, assumeSalaryUnits: true }, {}).reason);
  assert.ok(resolve(question("Desired annual salary (USD)", ["100–120k", "120–140k"]), profile, {}).reason);
  assert.equal(resolve(question("Desired annual salary (USD)", ["90,000–125k"]), profile, {}).value, "90,000–125k");
  assert.equal(resolve(question("Desired annual salary (USD)", [], "number"), profile, {}).value, "120000");
  assert.equal(resolve(question("Desired annual salary (USD)", [], "text"), profile, {}).value, "120000");
  assert.equal(resolve(question("What is the expected level of competition?", ["100000", "120000"]), profile,
    { question: "100000" }).value, "100000");
});

test("the visible question takes priority over HTML names and the control type selects a value list", () => {
  const types = { select: ["Infrastructure", "Platform"], text: ["Operations"] };
  const fields = { "team preference": types, "other": { select: ["Other"] } };
  const entry = findTrainedField(fields, { name: "other", kind: "select", label: "Team preference?" });
  assert.equal(entry.types, types);
  assert.equal(findTrainedField(fields, { name: "candidate[teamPreference]", kind: "select", label: "Choose your team" }).types, types);
  assert.equal(findTrainedField(fields, { name: "team_preference", kind: "select", label: "What is your previous team?" }), undefined);
  assert.equal(findTrainedField(fields, { name: "team_preference", kind: "textarea" }), undefined);
  assert.deepEqual(trainedAnswer(entry), { ambiguous: true });
  assert.deepEqual(trainedAnswer(entry, ["Platform", "Other"]), { value: "Platform" });
  assert.deepEqual(trainedAnswer(entry, ["Operations", "Other"]), { value: "Operations" });
  assert.deepEqual(trainedAnswer(entry, ["Platform", "Operations"], "Old label"), { value: "Platform" });
  assert.deepEqual(trainedAnswer(entry, ["Platform", "Operations"], "Operations"), { value: "Operations" });
  assert.deepEqual(trainedAnswer({ ...entry, type: "text" }), { value: "Operations" });
});

test("reuse single answers across controls and match only an available option on the same question", () => {
  const questions = { "what is your gender": { radio: ["Male", "Man"], custom: [] } };
  const lookup = (kind, options) => trainedAnswer(findTrainedField(questions,
    { kind, name: "random_1", label: "What is YOUR gender? (required)" }), options);
  assert.deepEqual(lookup("text"), { value: "Male" });
  assert.deepEqual(lookup("select", ["Female", "Man"]), { value: "Man" });
  assert.deepEqual(lookup("custom", ["MALE", "Female"]), { value: "MALE" });
  assert.deepEqual(lookup("radio", ["Man", "Woman"]), { value: "Man" });
  assert.deepEqual(lookup("radio", ["Woman", "Decline"]), {});
  assert.deepEqual(lookup("radio", ["Male", "MALE"]), {});
  assert.deepEqual(lookup("multi", ["Man", "Woman"]), {});
  assert.deepEqual(trainedAnswer({ question: "what is your gender", type: "radio", types: { text: ["Male"] } },
    ["Woman", "Man"]), { value: "Man" });
  assert.deepEqual(trainedAnswer({ question: "unrelated", type: "radio", types: { text: ["Male"] } }, ["Man"]), {});
  assert.deepEqual(trainedAnswer({ question: "years", type: "number", types: { input: ["Seven", "7"] } }), { value: "7" });
  assert.deepEqual(trainedAnswer({ question: "start", type: "month", types: { text: ["Two weeks"] } }), {});
});

test("single-select accepts legacy values, prioritizes unique labels and rejects ambiguous codes", () => {
  const field = { kind: "select", type: "select-one", label: "Region" };
  const entry = findTrainedField({ region: { select: ["WA"], radio: ["Other"] } }, field);
  assert.equal(entry.type, "select-one");
  assert.deepEqual(trainedAnswer(entry, ["Washington", "Other"], undefined, ["WA", "other"]), { value: "Washington" });
  assert.deepEqual(trainedAnswer(entry, ["WA", "Other"], undefined, ["a", "WA"]), { value: "WA" });
  assert.deepEqual(trainedAnswer(entry, ["West", "East"], undefined, ["WA", "WA"]), {});
  assert.deepEqual(trainedAnswer(entry, ["West", "West"], undefined, ["WA", "EA"]), {});
  assert.deepEqual(trainedAnswer({ ...entry, type: "select-multiple" }, ["WA"]), {});
  assert.deepEqual(trainedAnswer({ ...entry, type: "select-multiple", types: { multi: [["West", "East"]] } },
    ["West", "East"]), { value: ["West", "East"] });
});

test("multiple distinct compatible answers need review, and checkbox combinations stay together", () => {
  const entry = { question: "team", type: "radio", types: { radio: [], select: ["Data"], text: ["Product"] } };
  assert.deepEqual(trainedAnswer(entry, ["Data", "Product"]), { ambiguous: true });
  assert.deepEqual(trainedAnswer(entry, ["Data", "Engineering"]), { value: "Data" });
  const multi = { question: "tools", type: "multi", types: { multi: [["A", "B"], ["B", "C"]] } };
  assert.deepEqual(trainedAnswer(multi, ["A", "B"]), { value: ["A", "B"] });
  assert.deepEqual(trainedAnswer(multi, ["A", "C"]), {});
  assert.deepEqual(trainedAnswer({ ...multi, type: "text" }), {});
});
