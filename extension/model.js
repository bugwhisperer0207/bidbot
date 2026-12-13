import "./answers.js";

const { answerValue } = globalThis.bidbotAnswers;
const trainingDatabase = "trainingAnswersJson";
const trainingFile = "trainingFileHandle";

export function webUrl(value) {
  let url;
  try {
    url = new URL(String(value ?? "").trim());
  } catch {
    throw new Error("Enter a valid HTTP or HTTPS page URL.");
  }
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) {
    throw new Error("Enter a valid HTTP or HTTPS page URL.");
  }
  return url;
}

export function applicationTabUrl(tab) {
  if (!tab?.url) {
    const error = new Error("Bidbot needs access to this tab. Click Bidbot’s toolbar icon on the application page, then try again.");
    error.code = "tab-access";
    throw error;
  }
  return webUrl(tab.url).href;
}

export function jobKey(value) {
  const url = webUrl(value);
  for (const name of [...url.searchParams.keys()]) {
    if (/^(utm_.+|gclid|fbclid)$/i.test(name) ||
        (url.hostname === "myjobs.adp.com" && name.toLowerCase() === "myjobstoken")) url.searchParams.delete(name);
  }
  url.searchParams.sort();
  url.pathname = url.pathname.replace(/\/+$/, "") || "/";
  return url.href;
}

export function hostPattern(value) {
  const url = webUrl(value);
  return `${url.protocol}//${url.hostname}/*`;
}

export function findJob(jobs, url) {
  const key = jobKey(url);
  const matches = jobs.filter(job =>
    jobKey(job.posting) === key || (job.application && jobKey(job.application) === key)
  );
  if (matches.length > 1) throw new Error("Multiple saved jobs match this page. Check your job URLs in Settings.");
  return matches[0];
}

function openJobs() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("bidbot", 4);
    request.onupgradeneeded = event => {
      if (event.oldVersion < 1) request.result.createObjectStore("jobs", { keyPath: "id" });
      if (event.oldVersion < 2) request.result.createObjectStore("preferences");
      if (event.oldVersion < 3) request.result.createObjectStore("resumeArchive", { keyPath: "id" });
      if (event.oldVersion < 4) {
        const preferences = request.transaction.objectStore("preferences");
        preferences.delete("trainedFields");
        preferences.put("{}", trainingDatabase);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function useStore(name, mode, operation) {
  const db = await openJobs();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction(name, mode);
      const request = operation(transaction.objectStore(name));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    db.close();
  }
}

const useJobs = (mode, operation) => useStore("jobs", mode, operation);
export const listJobs = () => useJobs("readonly", store => store.getAll());
export const saveJob = job => useJobs("readwrite", store => store.put(job));
export const removeJob = id => useJobs("readwrite", store => store.delete(id));
export const getDefaultResume = () => useStore("preferences", "readonly", store => store.get("defaultResume"));
export const setDefaultResume = resume => useStore("preferences", "readwrite", store => store.put(resume, "defaultResume"));
export const getActiveDownload = () => useStore("preferences", "readonly", store => store.get("activeDownload"));
export const setActiveDownload = source => useStore("preferences", "readwrite", store => store.put(source, "activeDownload"));
export const getDownloadFolder = () => useStore("preferences", "readonly", store => store.get("downloadFolder"));
export const setDownloadFolder = folder => useStore("preferences", "readwrite", store => store.put(folder, "downloadFolder"));
export const saveResumeArchive = item => useStore("resumeArchive", "readwrite", store => store.put(item));
export const listResumeArchive = () => useStore("resumeArchive", "readonly", store => store.getAll());
export const getLearned = scope => useStore("preferences", "readonly", store => store.get(`answers:${scope}`));
export const getLayouts = scope => useStore("preferences", "readonly", store => store.get(`layouts:${scope}`));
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

export function rememberLayouts(scope, layouts) {
  return useStore("preferences", "readwrite", store => {
    const key = `layouts:${scope}`;
    const request = store.get(key);
    request.onsuccess = () => {
      const signature = item => JSON.stringify([item.step || null, item.tag || null, item.id || item.caption || "", [...item.anchors].sort()]);
      const current = new Map();
      for (const layout of [...layouts, ...(request.result || [])]) {
        const key = signature(layout);
        if (!current.has(key)) current.set(key, layout);
      }
      store.put([...current.values()].slice(0, 30), key);
    };
    return request;
  });
}

export function learnAnswer(scope, key, value) {
  return learnAnswers(scope, { [key]: value });
}

export function learnAnswers(scope, entries) {
  return useStore("preferences", "readwrite", store => {
    const record = `answers:${scope}`;
    const request = store.get(record);
    request.onsuccess = () => store.put({ ...request.result, ...entries }, record);
    return request;
  });
}

export async function importLocalProfile() {
  const { localProfileImported, profile = {} } = await chrome.storage.local.get(["localProfileImported", "profile"]);
  const response = await fetch(chrome.runtime.getURL("local-profile.json")).catch(() => null);
  if (!response?.ok) return;
  const data = await response.json();
  const revision = data.revision || true;
  if (localProfileImported === revision) return;
  if (data.resume && !await getDefaultResume()) {
    const { name, type, base64 } = data.resume;
    await setDefaultResume(new File([Uint8Array.from(atob(base64), character => character.charCodeAt(0))], name, { type }));
  }
  if (data.jobs?.length) {
    const currentJobs = await listJobs();
    for (const job of data.jobs) {
      if (!findJob(currentJobs, job.posting) && (!job.application || !findJob(currentJobs, job.application))) {
        if (job.useDefaultResume) job.resume = await getDefaultResume();
        await saveJob(job);
        currentJobs.push(job);
      }
    }
  }
  for (const { url, key, value } of data.formAnswers || []) {
    const page = jobKey(url);
    const job = findJob(await listJobs(), url);
    if (job) await setJobAnswer(job.id, page, key, value);
    else await learnAnswer(page, key, value);
  }
  const evidence = new Map((data.profile.evidence || []).map(entry => [entry.skill.toLowerCase(), entry]));
  for (const entry of profile.evidence || []) evidence.set(entry.skill.toLowerCase(), entry);
  await chrome.storage.local.set({
    profile: { ...profile, ...data.profile, evidence: [...evidence.values()] },
    localProfileImported: revision
  });
  return data.formAnswers?.length || 0;
}

export function setJobAnswer(id, page, key, value) {
  return useJobs("readwrite", store => {
    const request = store.get(id);
    request.onsuccess = () => {
      if (!request.result) return;
      const job = request.result;
      const answers = job.answers || {};
      store.put({ ...job, answers: { ...answers, [page]: { ...answers[page], [key]: value } } });
    };
    return request;
  });
}
