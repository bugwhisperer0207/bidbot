import { findJob, jobKey } from "../shared/urls.js";
import { listJobs, saveJob, setJobAnswer } from "./jobs.js";
import { getDefaultResume, setDefaultResume } from "./resumes.js";
import { learnAnswer } from "./verified.js";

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
