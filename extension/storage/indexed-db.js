export const trainingDatabase = "trainingAnswersJson";

function openJobs() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("bidbot", 5);
    request.onupgradeneeded = event => {
      if (event.oldVersion < 1) request.result.createObjectStore("jobs", { keyPath: "id" });
      if (event.oldVersion < 2) request.result.createObjectStore("preferences");
      if (event.oldVersion < 3) request.result.createObjectStore("resumeArchive", { keyPath: "id" });
      if (event.oldVersion < 4) {
        const preferences = request.transaction.objectStore("preferences");
        preferences.delete("trainedFields");
        preferences.put("{}", trainingDatabase);
      }
      if (event.oldVersion < 5) {
        // Remove only the old per-page and per-site form layouts.
        request.transaction.objectStore("preferences").delete(IDBKeyRange.bound("layouts:", "layouts;", false, true));
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function useStore(name, mode, operation) {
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
