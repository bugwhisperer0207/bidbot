import { useStore } from "./indexed-db.js";

export const getLearned = scope => useStore("preferences", "readonly", store => store.get(`answers:${scope}`));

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
