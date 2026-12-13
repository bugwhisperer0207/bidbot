import { useStore } from "./indexed-db.js";

export const getLearned = scope => useStore("preferences", "readonly", store => store.get(`answers:${scope}`));
export const getLayouts = scope => useStore("preferences", "readonly", store => store.get(`layouts:${scope}`));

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
