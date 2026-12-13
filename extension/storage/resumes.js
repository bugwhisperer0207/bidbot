import { useStore } from "./indexed-db.js";

export const getDefaultResume = () => useStore("preferences", "readonly", store => store.get("defaultResume"));
export const setDefaultResume = resume => useStore("preferences", "readwrite", store => store.put(resume, "defaultResume"));
export const getActiveDownload = () => useStore("preferences", "readonly", store => store.get("activeDownload"));
export const setActiveDownload = source => useStore("preferences", "readwrite", store => store.put(source, "activeDownload"));
export const getDownloadFolder = () => useStore("preferences", "readonly", store => store.get("downloadFolder"));
export const setDownloadFolder = folder => useStore("preferences", "readwrite", store => store.put(folder, "downloadFolder"));
export const saveResumeArchive = item => useStore("resumeArchive", "readwrite", store => store.put(item));
export const listResumeArchive = () => useStore("resumeArchive", "readonly", store => store.getAll());

async function snapshot(file) {
  if (!file.size || file.size > 5 * 1024 * 1024) throw new Error("Choose a resume between 1 byte and 5 MB.");
  const bytes = await file.arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
  return { bytes, hash };
}

async function source(job) {
  if (job.downloadHandle?.name === job.downloadName) return { handle: job.downloadHandle };
  const folder = await getDownloadFolder();
  if (!folder) throw new Error("Link this Downloads file or choose a resume folder in Bidbot Settings.");
  return { folder, handle: await folder.getFileHandle(job.downloadName) };
}

export async function readDownload(job) {
  try {
    const { handle } = await source(job);
    const file = await handle.getFile();
    const { bytes, hash } = await snapshot(file);
    return { file: new File([bytes], file.name, { type: file.type }), hash };
  } catch (error) {
    if (error.name === "NotAllowedError") throw new Error("Grant access to the resume source in Bidbot Settings.");
    if (error.name === "NotFoundError") throw new Error("The named resume is missing from the linked source.");
    throw error;
  }
}

export async function archiveDownload(job, { name, hash }) {
  if (!job || job.downloadName !== name) throw new Error("The saved resume source changed.");
  const { folder, handle } = await source(job);
  const target = folder || handle;
  if (await target.queryPermission({ mode: "readwrite" }) !== "granted") {
    throw new Error("Allow cleanup access in Bidbot Settings. The source file is still present.");
  }
  if (!folder && typeof handle.remove !== "function") {
    throw new Error("This browser can clear files in a linked resume folder. The individually linked source is still present.");
  }
  const file = await handle.getFile();
  const copy = await snapshot(file);
  if (copy.hash !== hash) throw new Error("The resume changed after attachment. The source was kept.");
  const archiveName = job.archiveName || name;
  const backup = new File([copy.bytes], archiveName, { type: file.type, lastModified: file.lastModified });
  await saveResumeArchive({ id: `${hash}:${name}`, file: backup, archivedAt: Date.now() });
  const latest = await handle.getFile();
  if ((await snapshot(latest)).hash !== hash) throw new Error("The resume changed during cleanup. The source was kept.");
  if (folder) await folder.removeEntry(name);
  else await handle.remove();
}
