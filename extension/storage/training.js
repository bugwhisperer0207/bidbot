import "../autofill/answers.js";
import { trainingDatabase, useStore } from "./indexed-db.js";

const { answerValue } = globalThis.bidbotAnswers;
const trainingFile = "trainingFileHandle";

const getBrowserTraining = async () => JSON.parse(
  await useStore("preferences", "readonly", store => store.get(trainingDatabase)) || "{}"
);
export const getTrainingFile = () => useStore("preferences", "readonly", store => store.get(trainingFile));

async function readTrainingFile(handle) {
  if (await handle.queryPermission({ mode: "read" }) !== "granted") {
    throw new Error("Restore access to the training JSON in Bidbot Settings.");
  }
  const text = await (await handle.getFile()).text();
  if (!text.trim()) return {};
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("The training file contains invalid JSON.");
  }
  if (data?.version !== 1 || !data.fields || typeof data.fields !== "object" || Array.isArray(data.fields) ||
      Object.entries(data.fields).some(([key, field]) => !field || typeof field.type !== "string" ||
        typeof field.question !== "string" || key !== JSON.stringify([field.type, field.question]) ||
        !Array.isArray(field.answers) || field.answers.some(answer => !answer ||
          !(typeof answer.value === "string" || (Array.isArray(answer.value) && answer.value.every(value => typeof value === "string"))) ||
          !answer.context || typeof answer.context !== "object" || Array.isArray(answer.context)))) {
    throw new Error("Choose a Bidbot training JSON file or an empty file.");
  }
  return data.fields;
}

async function writeTrainingFile(handle, fields) {
  if (await handle.queryPermission({ mode: "readwrite" }) !== "granted") {
    throw new Error("Restore write access to the training JSON in Bidbot Settings.");
  }
  const stream = await handle.createWritable();
  try {
    await stream.write(JSON.stringify({ version: 1, fields }, null, 2) + "\n");
    await stream.close();
  } catch (error) {
    await stream.abort().catch(() => {});
    throw error;
  }
}

export async function readTrainingDatabase() {
  const handle = await getTrainingFile();
  const fields = await (handle ? readTrainingFile(handle) : getBrowserTraining());
  return { handle, fields };
}

export const getTrainedFields = async () => (await readTrainingDatabase()).fields;

function writeTrainingDatabase(handle, fields) {
  return handle ? writeTrainingFile(handle, fields) :
    useStore("preferences", "readwrite", store => store.put(JSON.stringify(fields), trainingDatabase));
}

export function updateTrainingValues(snapshot, edits) {
  return navigator.locks.request(trainingFile, async () => {
    const current = await readTrainingDatabase();
    if (Boolean(current.handle) !== Boolean(snapshot.handle) ||
        (current.handle && !await current.handle.isSameEntry(snapshot.handle))) {
      throw new Error("The active database changed. Reopen the editor before saving.");
    }
    for (const { signature, index, value } of edits) {
      const original = snapshot.fields[signature]?.answers[index];
      const answer = current.fields[signature]?.answers[index];
      if (!original || JSON.stringify(original) !== JSON.stringify(answer)) {
        throw new Error("A saved answer changed. Reopen the editor to load the latest values.");
      }
      const valid = Array.isArray(original.value) ? Array.isArray(value) && value.length > 0 &&
        value.every(item => typeof item === "string" && item.trim()) : typeof value === "string" && value.trim();
      if (!valid) throw new Error("Enter a value for each edited answer before saving.");
      answer.value = value;
    }
    await writeTrainingDatabase(current.handle, current.fields);
    return current;
  });
}

const sameTrainingAnswer = (a, b) => a.posting === b.posting && answerValue(a.value) === answerValue(b.value) &&
  JSON.stringify(a.context) === JSON.stringify(b.context);

export function linkTrainingFile(handle) {
  return navigator.locks.request(trainingFile, async () => {
    const fields = await readTrainingFile(handle);
    if (!await getTrainingFile()) {
      for (const [key, field] of Object.entries(await getBrowserTraining())) {
        const entry = fields[key] ??= { type: field.type, question: field.question, answers: [] };
        for (const answer of field.answers) {
          const existing = entry.answers.find(candidate => sameTrainingAnswer(candidate, answer));
          if (!existing) entry.answers.push(answer);
          else if ((answer.confirmedAt || 0) > (existing.confirmedAt || 0)) existing.confirmedAt = answer.confirmedAt;
        }
      }
    }
    await writeTrainingFile(handle, fields);
    await useStore("preferences", "readwrite", store => store.put(handle, trainingFile));
  });
}

export function rememberFields(fields, posting) {
  return navigator.locks.request(trainingFile, async () => {
    const { handle, fields: records } = await readTrainingDatabase();
    let added = 0;
    const confirmedAt = Date.now();
    for (const { signature, value, saveValue, context } of fields) {
      const [type, question] = JSON.parse(signature);
      const entry = records[signature] ??= { type, question, answers: [] };
      if (!saveValue) continue;
      const answer = { value, context, posting, confirmedAt };
      const existing = entry.answers.find(candidate => sameTrainingAnswer(candidate, answer));
      if (existing) existing.confirmedAt = confirmedAt;
      else {
        entry.answers.push(answer);
        added++;
      }
    }
    await writeTrainingDatabase(handle, records);
    return added;
  });
}
