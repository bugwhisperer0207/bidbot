import assert from "node:assert/strict";
import { test } from "node:test";
import "../../extension/autofill/answers.js";

const { resolve, trainedAnswer } = globalThis.bidbotAnswers;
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

test("trained answers use the form context and available choices to resolve variants", () => {
  const entry = { answers: [
    { value: "Infrastructure", context: { form: "department" } },
    { value: "Platform", context: { form: "assignment" } }
  ] };
  assert.deepEqual(trainedAnswer(entry, { form: "assignment" }), { value: "Platform" });
  assert.deepEqual(trainedAnswer(entry, {}), { ambiguous: true });
  assert.deepEqual(trainedAnswer(entry, {}, ["Platform", "Other"]), { value: "Platform" });
  const disclosure = { answers: [{ value: "Decline", context: {}, posting: "job-one", postingOnly: true }] };
  assert.deepEqual(trainedAnswer(disclosure, {}, [], "job-one"), { value: "Decline" });
  assert.deepEqual(trainedAnswer(disclosure, {}, [], "job-two"), { value: "Decline" });
});
