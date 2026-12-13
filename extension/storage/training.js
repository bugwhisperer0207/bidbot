import { trainingDatabase, useStore } from "./indexed-db.js";
import { addTrainingValue, mergeQuestions, parseTraining, serializeTraining } from "./training-format.js";

const trainingFile = "trainingFileHandle";

const getBrowserTraining = async () => parseTraining(
  await useStore("preferences", "readonly", store => store.get(trainingDatabase)) || "{}", true
);
export const getTrainingFile = () => useStore("preferences", "readonly", store => store.get(trainingFile));

async function readTrainingFile(handle) {
  if (await handle.queryPermission({ mode: "read" }) !== "granted") {
    throw new Error("Restore access to the training JSON in Bidbot Settings.");
  }
  return parseTraining(await (await handle.getFile()).text());
}

async function writeTrainingFile(handle, questions) {
  if (await handle.queryPermission({ mode: "readwrite" }) !== "granted") {
    throw new Error("Restore write access to the training JSON in Bidbot Settings.");
  }
  const stream = await handle.createWritable();
  try {
    await stream.write(serializeTraining(questions));
    await stream.close();
  } catch (error) {
    await stream.abort().catch(() => {});
    throw error;
  }
}

export async function readTrainingDatabase() {
  const handle = await getTrainingFile();
  const questions = await (handle ? readTrainingFile(handle) : getBrowserTraining());
  return { handle, questions };
}

export const getTrainedFields = async () => (await readTrainingDatabase()).questions;

function writeTrainingDatabase(handle, questions) {
  return handle ? writeTrainingFile(handle, questions) :
    useStore("preferences", "readwrite", store => store.put(serializeTraining(questions), trainingDatabase));
}

export function updateTrainingValues(snapshot, edits) {
  return navigator.locks.request(trainingFile, async () => {
    const current = await readTrainingDatabase();
    if (Boolean(current.handle) !== Boolean(snapshot.handle) ||
        (current.handle && !await current.handle.isSameEntry(snapshot.handle))) {
      throw new Error("The active database changed. Reopen the editor before saving.");
    }
    for (const { question, type, index, value } of edits) {
      const original = snapshot.questions[question]?.[type]?.[index];
      const values = current.questions[question]?.[type];
      if (original === undefined || JSON.stringify(original) !== JSON.stringify(values?.[index])) {
        throw new Error("A saved answer changed. Reopen the editor to load the latest values.");
      }
      const valid = Array.isArray(original) ? Array.isArray(value) && value.length > 0 &&
        value.every(item => typeof item === "string" && item.trim()) : typeof value === "string" && value.trim();
      if (!valid) throw new Error("Enter a value for each edited answer before saving.");
      values[index] = value;
    }
    current.questions = mergeQuestions(Object.create(null), current.questions);
    await writeTrainingDatabase(current.handle, current.questions);
    return current;
  });
}

export function linkTrainingFile(handle) {
  return navigator.locks.request(trainingFile, async () => {
    const questions = await readTrainingFile(handle);
    if (!await getTrainingFile()) mergeQuestions(questions, await getBrowserTraining());
    await writeTrainingFile(handle, questions);
    await useStore("preferences", "readwrite", store => store.put(handle, trainingFile));
  });
}

export function rememberFields(fields) {
  return navigator.locks.request(trainingFile, async () => {
    const { handle, questions } = await readTrainingDatabase();
    let added = 0;
    for (const { question, type, value } of fields) {
      if (addTrainingValue(questions, question, type, value)) added++;
    }
    await writeTrainingDatabase(handle, questions);
    return added;
  });
}
