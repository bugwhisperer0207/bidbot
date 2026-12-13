import "../autofill/answers.js";

const { answerValue, normalizeQuestion, normalize, canonicalType } = globalThis.bidbotAnswers;
const invalid = () => new Error("Choose a Bidbot training JSON file or an empty file.");
const isObject = value => value && typeof value === "object" && !Array.isArray(value);

// Use the same question -> type -> values index in memory and on disk.
export function addTrainingValue(questions, question, type, value) {
  if (typeof question !== "string" || typeof type !== "string") throw invalid();
  question = normalizeQuestion(question);
  type = canonicalType(normalize(type));
  if (!question || !type || (value !== null && typeof value !== "string" &&
      !(Array.isArray(value) && value.every(choice => typeof choice === "string")))) throw invalid();
  if (!Object.hasOwn(questions, question)) {
    Object.defineProperty(questions, question, { value: Object.create(null), enumerable: true });
  }
  const values = questions[question][type] ??= [];
  if (value === null || values.some(saved => answerValue(saved) === answerValue(value))) return false;
  values.push(value);
  return true;
}

export function mergeQuestions(questions, source) {
  if (!isObject(source)) throw invalid();
  for (const [question, types] of Object.entries(source)) {
    if (!isObject(types) || !Object.keys(types).length) throw invalid();
    for (const [type, values] of Object.entries(types)) {
      if (!Array.isArray(values)) throw invalid();
      if (!values.length) addTrainingValue(questions, question, type, null);
      for (const value of values) addTrainingValue(questions, question, type, value);
    }
  }
  return questions;
}

export function parseTraining(text, browserData = false) {
  const questions = Object.create(null);
  if (!text.trim()) return questions;
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("The training file contains invalid JSON.");
  }
  if (data?.version === 3) return mergeQuestions(questions, data.questions);
  if (data?.version === 2 && Array.isArray(data.fields)) {
    for (const record of data.fields) {
      if (!isObject(record)) throw invalid();
      addTrainingValue(questions, record.question, record.type, record.value);
    }
    return questions;
  }
  const legacy = data?.version === 1 ? data.fields : browserData && data?.version === undefined ? data : null;
  if (!isObject(legacy)) throw invalid();
  for (const [key, record] of Object.entries(legacy)) {
    if (!record || key !== JSON.stringify([record.type, record.question]) || !Array.isArray(record.answers)) throw invalid();
    if (!record.answers.length) addTrainingValue(questions, record.question, record.type, null);
    for (const answer of record.answers) addTrainingValue(questions, record.question, record.type, answer?.value);
  }
  return questions;
}

export function serializeTraining(questions) {
  return JSON.stringify({ version: 3, questions }, null, 2) + "\n";
}
