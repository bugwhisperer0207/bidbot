import { useStore } from "./indexed-db.js";

const useJobs = (mode, operation) => useStore("jobs", mode, operation);
export const listJobs = () => useJobs("readonly", store => store.getAll());
export const saveJob = job => useJobs("readwrite", store => store.put(job));
export const removeJob = id => useJobs("readwrite", store => store.delete(id));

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
