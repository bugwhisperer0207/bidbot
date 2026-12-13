import { llmEnabled, openAiOrigin } from "../ai/suggestions.js";
import { findJob, jobKey, webUrl } from "../shared/urls.js";
import { listJobs, removeJob, saveJob } from "../storage/jobs.js";
import { importLocalProfile } from "../storage/local-profile.js";
import { getActiveDownload, getDefaultResume, getDownloadFolder, listResumeArchive,
  setActiveDownload, setDefaultResume, setDownloadFolder } from "../storage/resumes.js";
import { getTrainingFile, linkTrainingFile, readTrainingDatabase, updateTrainingValues } from "../storage/training.js";

if (llmEnabled) {
  document.querySelector("#ai-settings").hidden = false;
  const aiForm = document.querySelector("#ai-provider");
  const aiStatus = document.querySelector("#ai-status");
  const chromeAiStatus = document.querySelector("#chrome-ai-status");
  const enableChromeAi = document.querySelector("#enable-chrome-ai");
  enableChromeAi.addEventListener("click", async () => {
    enableChromeAi.disabled = true;
    chromeAiStatus.textContent = "Preparing Chrome’s on-device model…";
    try {
      const session = await LanguageModel.create({
        monitor(target) {
          target.addEventListener("downloadprogress", event => {
            chromeAiStatus.textContent = `Downloading Chrome’s model: ${Math.round(event.loaded * 100)}%.`;
          });
        }
      });
      session.destroy();
      chromeAiStatus.textContent = "Chrome’s on-device model is ready.";
    } catch (error) {
      chromeAiStatus.textContent = error.message;
      enableChromeAi.disabled = false;
    }
  });
  aiForm.addEventListener("submit", async event => {
    event.preventDefault();
    const values = new FormData(aiForm);
    try {
      const apiKey = values.get("apiKey").trim();
      const model = values.get("model").trim();
      if (!apiKey || !model) throw new Error("Enter an API key and model name.");
      if (!await chrome.permissions.request({ origins: [openAiOrigin] })) throw new Error("OpenAI access was declined.");
      await chrome.storage.session.set({ aiProvider: { apiKey, model } });
      aiForm.elements.apiKey.value = "";
      aiStatus.textContent = "OpenAI connected for this browser session.";
    } catch (error) {
      aiStatus.textContent = error.message;
    }
  });
  document.querySelector("#disconnect-ai").addEventListener("click", async () => {
    await chrome.storage.session.remove("aiProvider");
    aiStatus.textContent = "OpenAI disconnected. Bidbot uses Chrome’s on-device model when available.";
  });
  const { aiProvider } = await chrome.storage.session.get("aiProvider");
  if (aiProvider) {
    aiForm.elements.model.value = aiProvider.model;
    aiStatus.textContent = "OpenAI connected for this browser session.";
  }
  if (globalThis.LanguageModel) {
    void LanguageModel.availability().then(availability => {
      if (chromeAiStatus.textContent) return;
      const descriptions = {
        available: "Chrome’s on-device model is ready.",
        downloadable: "Chrome’s on-device model is available to download.",
        downloading: "Chrome is downloading its on-device model."
      };
      chromeAiStatus.textContent = descriptions[availability] || "Chrome’s on-device model is unavailable in this browser.";
      enableChromeAi.disabled = ["available", "unavailable"].includes(availability);
    }).catch(() => {});
  } else {
    enableChromeAi.disabled = true;
    chromeAiStatus.textContent = "Chrome’s on-device model is unavailable in this browser.";
  }
}

const profileForm = document.querySelector("#profile");
const profileFields = document.querySelector("#profile-fields");
const experience = document.querySelector("#experience");
const jobForm = document.querySelector("#job");
const jobList = document.querySelector("#jobs");
const cancel = document.querySelector("#cancel");
const trainingStatus = document.querySelector("#training-file-status");
const linkTraining = document.querySelector("#link-training-file");
const restoreTraining = document.querySelector("#restore-training-access");
const editTraining = document.querySelector("#edit-training-database");
const trainingEditor = document.querySelector("#training-editor");
const trainingSearch = document.querySelector("#training-search");
const trainingEntries = document.querySelector("#training-entries");
const editorStatus = document.querySelector("#training-editor-status");
const saveTraining = document.querySelector("#save-training-values");
const closeTraining = document.querySelector("#close-training-editor");
let trainingHandle;
let trainingSnapshot;
let trainingInputs = [];

async function showTrainingFile() {
  if (!trainingHandle) {
    trainingStatus.textContent = "Training data is stored in Chrome. Link a JSON file to keep it in your project folder.";
    restoreTraining.hidden = true;
    return;
  }
  const writable = await trainingHandle.queryPermission({ mode: "readwrite" }) === "granted";
  trainingStatus.textContent = writable ? `Training data is saved to ${trainingHandle.name}.` :
    `Restore access to ${trainingHandle.name} to read and save training data.`;
  restoreTraining.hidden = writable;
}

linkTraining.addEventListener("click", async () => {
  linkTraining.disabled = true;
  try {
    const file = await showSaveFilePicker({ id: "bidbot-training", suggestedName: "bidbot-training.json",
      types: [{ description: "Bidbot training JSON", accept: { "application/json": [".json"] } }] });
    await linkTrainingFile(file);
    trainingHandle = file;
    await showTrainingFile();
  } catch (error) {
    if (error.name !== "AbortError") trainingStatus.textContent = error.message;
  } finally {
    linkTraining.disabled = false;
  }
});

restoreTraining.addEventListener("click", async () => {
  try {
    await trainingHandle.requestPermission({ mode: "readwrite" });
    await showTrainingFile();
  } catch (error) {
    trainingStatus.textContent = error.message;
  }
});

void getTrainingFile().then(async file => {
  trainingHandle = file;
  await showTrainingFile();
}).catch(error => { trainingStatus.textContent = error.message; });

function filterTrainingEntries() {
  const query = trainingSearch.value.trim().toLowerCase();
  for (const row of trainingEntries.children) row.hidden = !row.dataset.search.includes(query);
}

function showTrainingEntries() {
  trainingInputs = [];
  const sorted = Object.entries(trainingSnapshot.fields).sort(([, a], [, b]) => a.question.localeCompare(b.question));
  const rows = sorted.map(([signature, field]) => {
    const row = element("fieldset", "");
    row.dataset.search = `${field.question} ${field.type}`.toLowerCase();
    row.append(element("legend", field.question), element("p", field.type, { className: "hint" }));
    if (!field.answers.length) row.append(element("p", "No saved answer", { className: "hint" }));
    field.answers.forEach(({ value, context }, index) => {
      const multiple = Array.isArray(value);
      const original = multiple ? value.join("\n") : value;
      const input = element("textarea", "", { rows: 2, value: original });
      const label = element("label", `Answer ${index + 1}${multiple ? " (one choice per line)" : ""}`);
      const description = [context.form, context.section, context.help].filter(Boolean).join(" · ") || context.name || context.id;
      if (description) label.append(element("span", ` · ${description}`, { className: "hint" }));
      label.append(input);
      row.append(label);
      trainingInputs.push({ signature, index, input, original, multiple });
    });
    return row;
  });
  trainingEntries.replaceChildren(...rows);
  filterTrainingEntries();
  saveTraining.disabled = !trainingInputs.length;
  editorStatus.textContent = rows.length ? "" : "There are no training records yet.";
}

editTraining.addEventListener("click", async () => {
  if (!trainingEditor.hidden) return;
  editTraining.disabled = true;
  try {
    trainingSnapshot = await readTrainingDatabase();
    trainingSearch.value = "";
    showTrainingEntries();
    trainingEditor.hidden = false;
    editTraining.setAttribute("aria-expanded", "true");
    trainingSearch.focus();
  } catch (error) {
    trainingStatus.textContent = error.message;
  } finally {
    editTraining.disabled = false;
  }
});

trainingSearch.addEventListener("input", filterTrainingEntries);
closeTraining.addEventListener("click", () => {
  trainingEditor.hidden = true;
  editTraining.setAttribute("aria-expanded", "false");
  editTraining.focus();
});

trainingEditor.addEventListener("submit", async event => {
  event.preventDefault();
  const edits = trainingInputs.filter(({ input, original }) => input.value !== original)
    .map(({ signature, index, input, multiple }) => ({ signature, index,
      value: multiple ? input.value.split(/\r?\n/).map(line => line.trim()).filter(Boolean) : input.value.trim() }));
  if (!edits.length) {
    editorStatus.textContent = "No changes to save.";
    return;
  }
  saveTraining.disabled = closeTraining.disabled = true;
  trainingEntries.inert = true;
  editorStatus.textContent = "Saving database…";
  try {
    trainingSnapshot = await updateTrainingValues(trainingSnapshot, edits);
    showTrainingEntries();
    editorStatus.textContent = `Saved ${edits.length} ${edits.length === 1 ? "answer" : "answers"} to the training database.`;
  } catch (error) {
    editorStatus.textContent = error.message;
  } finally {
    trainingEntries.inert = false;
    saveTraining.disabled = !trainingInputs.length;
    closeTraining.disabled = false;
  }
});

let editing;
let defaultResume;
let downloadFolder;
let downloadHandle;
let activeDownload;

const fields = [
  ["firstName", "First name"], ["lastName", "Last name"], ["preferredName", "Preferred first name"], ["fullName", "Full name"],
  ["email", "Email", "email"], ["phone", "Phone", "tel"], ["street", "Street address"], ["city", "City"],
  ["region", "State or province"], ["country", "Country"], ["postalCode", "Postal code"],
  ["linkedin", "LinkedIn URL", "url"], ["website", "Portfolio or website", "url"],
  ["headline", "Professional headline"],
  ["salary", "Target annual base salary (USD)", "number"]
];

function element(tag, text, attributes = {}) {
  const node = document.createElement(tag);
  node.textContent = text;
  Object.assign(node, attributes);
  return node;
}

for (const [name, title, type = "text"] of fields) {
  const label = element("label", title);
  const input = element("input", "", { name, type });
  if (type === "number") Object.assign(input, { min: "1", step: "0.01" });
  label.append(input);
  profileFields.append(label);
}

function addExperience({ skill = "", text = "" } = {}) {
  const row = element("fieldset", "");
  row.append(element("legend", "Experience answer"));
  const topic = element("label", "Topic");
  topic.append(element("input", "", { name: "skill", value: skill, required: true }));
  const answer = element("label", "Experience facts");
  answer.append(element("textarea", "", { name: "evidence", value: text, required: true, rows: 3 }));
  const remove = element("button", "Remove", { type: "button", className: "secondary" });
  remove.addEventListener("click", () => row.remove());
  row.append(topic, answer, remove);
  experience.append(row);
}

document.querySelector("#add-experience").addEventListener("click", () => {
  addExperience();
  experience.lastElementChild.querySelector("input").focus();
});

function validateResume(resume) {
  if (!resume?.size || resume.size > 5 * 1024 * 1024) throw new Error("Choose a resume between 1 byte and 5 MB.");
}

function renderDefaultResume() {
  document.querySelector("#default-resume-name").textContent = defaultResume ?
    `Saved for autofill: ${defaultResume.name}` : "No default resume saved.";
}

const activeStatus = document.querySelector("#active-download-status");
document.querySelector("#link-active-download").addEventListener("click", async () => {
  try {
    const [handle] = await showOpenFilePicker({ startIn: "downloads", multiple: false,
      types: [{ description: "PDF resume", accept: { "application/pdf": [".pdf"] } }] });
    validateResume(await handle.getFile());
    activeDownload = { id: crypto.randomUUID(), downloadName: handle.name, downloadHandle: handle, profileSource: true };
    await setActiveDownload(activeDownload);
    activeStatus.textContent = `Linked profile resume: ${handle.name}`;
  } catch (error) {
    if (error.name !== "AbortError") activeStatus.textContent = error.message;
  }
});

document.querySelector("#allow-active-cleanup").addEventListener("click", async () => {
  try {
    if (!activeDownload) throw new Error("Link the profile resume first.");
    const granted = await activeDownload.downloadHandle.requestPermission({ mode: "readwrite" });
    activeStatus.textContent = granted === "granted" ? "Profile resume cleanup access granted." : "Cleanup permission was declined.";
  } catch (error) {
    activeStatus.textContent = error.message;
  }
});

document.querySelector("#default-resume").addEventListener("submit", async event => {
  event.preventDefault();
  const status = document.querySelector("#default-resume-status");
  try {
    const file = event.currentTarget.elements.resume.files[0];
    validateResume(file);
    await setDefaultResume(file);
    defaultResume = file;
    renderDefaultResume();
    jobForm.elements.resume.required = false;
    status.textContent = "Default resume saved.";
  } catch (error) {
    status.textContent = error.message;
  }
});

profileForm.addEventListener("submit", async event => {
  event.preventDefault();
  const status = document.querySelector("#profile-status");
  try {
    const data = new FormData(profileForm);
    const { profile: previous = {} } = await chrome.storage.local.get("profile");
    const profile = { ...previous, ...Object.fromEntries(fields.map(([name]) => [name, data.get(name).trim()])) };
    if (previous.region !== profile.region) delete profile.regionCode;
    profile.fullName ||= [profile.firstName, profile.lastName].filter(Boolean).join(" ");
    profile.summary = data.get("summary").trim();
    profile.assumeSalaryUnits = data.has("assumeSalaryUnits");
    profile.evidence = data.getAll("skill").map((skill, index) =>
      ({ skill: skill.trim(), text: data.getAll("evidence")[index].trim() })
    ).filter(row => row.skill && row.text);
    await chrome.storage.local.set({ profile });
    status.textContent = "Profile saved.";
  } catch (error) {
    status.textContent = error.message;
  }
});

function edit(job) {
  editing = job;
  downloadHandle = job?.downloadHandle;
  jobForm.reset();
  jobForm.elements.posting.value = job?.posting || "";
  jobForm.elements.application.value = job?.application || "";
  jobForm.elements.downloadName.value = job?.downloadName || "";
  jobForm.elements.resume.required = false;
  document.querySelector("#job-heading").textContent = job ? "Edit job" : "Add a job";
  document.querySelector("#resume-hint").textContent = job?.resume ?
    `Current resume is ${job.resume.name}. Choose a file to replace it.` :
    defaultResume ? `Bidbot uses ${defaultResume.name} unless you choose a tailored resume.` :
      "Choose the resume for this posting. Maximum size is 5 MB.";
  cancel.hidden = !job;
  renderSource();
}

function renderSource() {
  const text = downloadHandle ? `Linked file: ${downloadHandle.name}` :
    downloadFolder ? `Resume folder: ${downloadFolder.name}` : "";
  document.querySelector("#source-status").textContent = text;
}

document.querySelector("#link-resume").addEventListener("click", async () => {
  try {
    [downloadHandle] = await showOpenFilePicker({
      startIn: "downloads", multiple: false,
      types: [{ description: "Resumes", accept: {
        "application/pdf": [".pdf"], "application/msword": [".doc"],
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document": [".docx"],
        "application/vnd.oasis.opendocument.text": [".odt"], "application/rtf": [".rtf"], "text/plain": [".txt"]
      } }]
    });
    jobForm.elements.downloadName.value = downloadHandle.name;
    renderSource();
  } catch (error) {
    if (error.name !== "AbortError") document.querySelector("#source-status").textContent = error.message;
  }
});

document.querySelector("#link-folder").addEventListener("click", async () => {
  try {
    downloadFolder = await showDirectoryPicker({ startIn: "downloads", mode: "readwrite" });
    await setDownloadFolder(downloadFolder);
    renderSource();
  } catch (error) {
    if (error.name !== "AbortError") document.querySelector("#source-status").textContent = error.message;
  }
});

document.querySelector("#allow-cleanup").addEventListener("click", async () => {
  const status = document.querySelector("#source-status");
  try {
    const source = downloadHandle || downloadFolder;
    if (!source) throw new Error("Link a file or choose a resume folder first.");
    if (downloadHandle && typeof source.remove !== "function") {
      throw new Error("Choose a writable resume folder to enable cleanup.");
    }
    const permission = await source.requestPermission({ mode: "readwrite" });
    status.textContent = permission === "granted" ? "Cleanup access granted." : "Cleanup access was declined.";
  } catch (error) {
    status.textContent = error.message;
  }
});

cancel.addEventListener("click", () => edit());
jobForm.addEventListener("submit", async event => {
  event.preventDefault();
  const status = document.querySelector("#job-status");
  const button = jobForm.querySelector("button[type=submit]");
  button.disabled = true;
  try {
    const posting = webUrl(jobForm.elements.posting.value).href;
    const applicationValue = jobForm.elements.application.value;
    const application = applicationValue ? webUrl(applicationValue).href : "";
    const resume = jobForm.elements.resume.files[0] || editing?.resume;
    const downloadName = jobForm.elements.downloadName.value.trim();
    if (downloadName && !/^[^<>:"/\\|?*\x00-\x1f]+\.(?:pdf|docx?|odt|rtf|txt)$/i.test(downloadName)) {
      throw new Error("Enter the resume's filename without folders.");
    }
    if (resume || (!defaultResume && !downloadName)) validateResume(resume);
    const jobs = (await listJobs()).filter(job => job.id !== editing?.id);
    if (findJob(jobs, posting) || (application && findJob(jobs, application))) {
      throw new Error("These URLs overlap with another saved job.");
    }
    await saveJob({
      id: editing?.id || crypto.randomUUID(), posting, application, resume, downloadName,
      downloadHandle: downloadName && downloadHandle?.name === downloadName ? downloadHandle : undefined,
      answers: editing && jobKey(posting) === jobKey(editing.posting) ? editing.answers : {}
    });
    edit();
    status.textContent = "Job saved.";
    await renderJobs();
  } catch (error) {
    status.textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

async function renderJobs() {
  const jobs = await listJobs();
  jobList.replaceChildren();
  if (!jobs.length) jobList.append(element("li", "No saved jobs yet.", { className: "hint" }));
  for (const job of jobs) {
    const item = element("li", "");
    item.append(element("a", job.posting, { href: job.posting, target: "_blank", rel: "noopener" }));
    item.append(element("p", job.downloadName || job.resume?.name || "Uses the default resume", { className: "hint" }));
    const actions = element("div", "", { className: "actions" });
    const editJob = element("button", "Edit", { className: "secondary" });
    editJob.addEventListener("click", () => {
      edit(job);
      document.querySelector("#job-status").textContent = "";
      jobForm.elements.posting.focus();
    });
    const remove = element("button", "Remove", { className: "secondary" });
    remove.addEventListener("click", async () => {
      if (!confirm(`Remove the saved job and resume mapping for ${job.posting}?`)) return;
      await removeJob(job.id);
      if (editing?.id === job.id) edit();
      await renderJobs();
    });
    actions.append(editJob, remove);
    item.append(actions);
    jobList.append(item);
  }
}

async function renderArchive() {
  const list = document.querySelector("#resume-archive");
  const records = (await listResumeArchive()).sort((a, b) => b.archivedAt - a.archivedAt);
  if (!records.length) list.append(element("li", "No resumes archived yet.", { className: "hint" }));
  for (const { file } of records) {
    const item = element("li", "");
    const link = element("a", file.name, { href: "#", download: file.name });
    link.addEventListener("click", event => {
      event.preventDefault();
      const href = URL.createObjectURL(file);
      const download = element("a", "", { href, download: file.name });
      download.click();
      setTimeout(() => URL.revokeObjectURL(href), 30000);
    });
    item.append(link);
    list.append(item);
  }
}

try {
  const importedAnswers = await importLocalProfile();
  defaultResume = await getDefaultResume();
  activeDownload = await getActiveDownload();
  if (activeDownload) activeStatus.textContent = `Linked profile resume: ${activeDownload.downloadName}`;
  downloadFolder = await getDownloadFolder();
  renderDefaultResume();
  edit();
  const { profile = {} } = await chrome.storage.local.get("profile");
  for (const [name] of fields) profileForm.elements[name].value = profile[name] || "";
  profileForm.elements.summary.value = profile.summary || "";
  profileForm.elements.assumeSalaryUnits.checked = profile.assumeSalaryUnits === true;
  profile.evidence?.forEach(addExperience);
  const work = profile.workHistory || [];
  const education = profile.education || [];
  document.querySelector("#history").hidden = !work.length && !education.length;
  for (const item of work) {
    document.querySelector("#work-history").append(element("li",
      `${item.title} · ${item.employer} · ${item.start} – ${item.end || "Present"}`));
  }
  for (const item of education) {
    document.querySelector("#education").append(element("li",
      `${item.institution} · ${item.degree}, ${item.field} · ${item.start} – ${item.end}`));
  }
  const command = (await chrome.commands.getAll()).find(command => command.name === "fill-application");
  document.querySelector("#shortcut").textContent = command?.shortcut || "your browser extension shortcut";
  await renderJobs();
  await renderArchive();
  if (importedAnswers) document.querySelector("#job-status").textContent = `Imported ${importedAnswers} confirmed form answers.`;
} catch (error) {
  document.querySelector("#job-status").textContent = error.message;
}
