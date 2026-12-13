import { applicationTabUrl, findJob, hostPattern, jobKey, webUrl } from "./shared/urls.js";
import { listJobs, setJobAnswer } from "./storage/jobs.js";
import { importLocalProfile } from "./storage/local-profile.js";
import { archiveDownload, getActiveDownload, getDefaultResume, readDownload } from "./storage/resumes.js";
import { getTrainedFields, rememberFields } from "./storage/training.js";
import { getLayouts, getLearned, learnAnswer, learnAnswers, rememberLayouts } from "./storage/verified.js";

const running = new Set();
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const reportKey = tabId => `report:${tabId}`;
const routeKey = tabId => `route:${tabId}`;
const answerScope = (url, step) => `verified:${jobKey(url)}${step?.number ? `|step:${step.number}` : ""}`;
const { answerValue, trainedAnswer } = globalThis.bidbotAnswers;
async function postingContext(url, step) {
  const bytes = new TextEncoder().encode(answerScope(url, step));
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), byte => byte.toString(16).padStart(2, "0")).join("");
}

function trainingRows(fields) {
  return fields.filter(field => field.signature).map(({ signature, context, saveValue, value }) =>
    ({ signature, context, saveValue, value: saveValue ? value : null }));
}

chrome.action.onClicked.addListener(tab => {
  if (tab.windowId !== undefined) void chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {});
  if (tab.url) void chrome.runtime.sendMessage({ type: "tab-access-refreshed", tabId: tab.id }).catch(() => {});
});

async function layoutsFor(url) {
  const [page, site] = await Promise.all([getLayouts(jobKey(url)), getLayouts(webUrl(url).origin)]);
  return [...(page || []), ...(site || [])];
}

async function report(tabId, data) {
  await chrome.storage.session.set({ [reportKey(tabId)]: data });
  const pending = data.review?.length || 0;
  const badge = data.running ? "…" : data.error ? "!" : pending ? String(pending) : "OK";
  await chrome.action.setBadgeBackgroundColor({ tabId, color: data.error || pending ? "#a34810" : "#146b5c" });
  await chrome.action.setBadgeText({ tabId, text: badge });
}

async function inspect(tabId, expected, previous, requireApplication) {
  const target = { tabId };
  const [layouts, trained] = await Promise.all([layoutsFor(expected), getTrainedFields()]);
  for (let attempt = 0; attempt < 12; attempt++) {
    const tab = await chrome.tabs.get(tabId);
    if (tab.status !== "complete" || tab.pendingUrl ||
        (previous && tab.url && jobKey(tab.url) === jobKey(previous) && attempt < 4)) {
      await wait(250);
      continue;
    }
    if (jobKey(applicationTabUrl(tab)) !== jobKey(expected)) {
      throw new Error("The page redirected or changed. Save the final application URL in Settings, then run autofill there.");
    }
    await chrome.scripting.executeScript({ target, files: ["autofill/answers.js", "autofill/form.js"] });
    const [{ result, documentId }] = await chrome.scripting.executeScript({
      target, args: [requireApplication, layouts, trained || {}], func: (strict, learned, fields) => globalThis.bidbotForm.inspect(strict, learned, fields)
    });
    if (!result) throw new Error("Bidbot couldn’t read this page. Refresh the application and try again.");
    if (jobKey(result.url) !== jobKey(expected)) throw new Error("The page changed. Run autofill again.");
    if (result.hasForm || (attempt >= 3 && result.links.length) || attempt === 11) {
      return { ...result, documentId, layouts, trained };
    }
    await wait(250);
  }
  throw new Error("The application page is still loading. Run autofill again when it is ready.");
}

async function readVerified(tabId, expected, pick = false, training = false) {
  if (running.has(tabId)) throw new Error("Wait for autofill to finish before reviewing the answers.");
  const tab = await chrome.tabs.get(tabId);
  const url = applicationTabUrl(tab);
  if (expected && expected.url !== url) throw new Error("The application changed. Review its answers again.");
  let target = { tabId };
  await chrome.scripting.executeScript({ target, files: ["autofill/answers.js", "autofill/form.js"] });
  const [layouts, trained] = await Promise.all([layoutsFor(url), getTrainedFields()]);
  if (expected?.layouts?.length) layouts.unshift(...expected.layouts);
  if (pick) {
    const [{ documentId, result: picked }] = await chrome.scripting.executeScript({
      target, func: () => globalThis.bidbotForm.pickLayout()
    });
    if (!picked?.layout) throw new Error(picked?.error || "Bidbot couldn’t read the selected field. Select it again.");
    layouts.unshift(picked.layout);
    target = { tabId, documentIds: [documentId] };
  }
  const [{ documentId, result }] = await chrome.scripting.executeScript({
    target, args: [url, layouts, trained || {}, training],
    func: (page, learned, fields, train) => globalThis.bidbotForm.captureAnswers(page, learned, fields, train)
  });
  if (!result) throw new Error("Bidbot couldn’t read the application fields. Refresh the application and try again.");
  if (expected && expected.documentId !== documentId) throw new Error("The application reloaded. Review its answers again.");
  if (expected && expected.step?.number !== result.step?.number) throw new Error("The application step changed. Review its answers again.");
  if (result.error) throw new Error(result.error);
  return { url, documentId, ...result };
}

async function unverified({ url, step, answers }) {
  const [form, site, trained, posting] = await Promise.all([
    getLearned(answerScope(url, step)), getLearned(`verified:${webUrl(url).origin}`), getTrainedFields(), postingContext(url, step)
  ]);
  return answers.filter(answer => {
    const learned = form?.[answer.key] ?? (answer.reusable ? site?.[answer.key] : undefined) ??
      trainedAnswer(trained[answer.signature], answer.context, answer.metadata.options.map(option => option.label), posting).value;
    return answerValue(learned?.value ?? learned) !== answerValue(answer.value);
  });
}

async function run(tabId, approvedDestination) {
  if (running.has(tabId)) return;
  running.add(tabId);
  try {
    await importLocalProfile();
    const tab = await chrome.tabs.get(tabId);
    const start = applicationTabUrl(tab);
    const jobs = await listJobs();
    const session = await chrome.storage.session.get(routeKey(tabId));
    const route = session[routeKey(tabId)];
    const job = findJob(jobs, start) ||
      (route && jobKey(route.url) === jobKey(start) && jobs.find(item => item.id === route.jobId));
    const defaultResume = await getDefaultResume();
    const activeDownload = await getActiveDownload();
    const { profile = {} } = await chrome.storage.local.get("profile");
    if (!job && !defaultResume && !activeDownload && !Object.keys(profile).length) {
      throw new Error("Save your candidate profile in Settings first.");
    }
    const strict = !job;

    await report(tabId, { running: true, url: start, jobId: job?.id });
    const posting = job && jobKey(start) === jobKey(job.posting);
    let destination = posting && job.application && jobKey(job.application) !== jobKey(start) ? job.application : null;
    let page;
    if (!destination) {
      page = await inspect(tabId, start, null, strict);
      if (!page.hasForm && page.links.length === 1) destination = page.links[0];
    }
    if (approvedDestination && destination !== approvedDestination) {
      throw new Error("The application destination changed. Run autofill again.");
    }
    if (destination) {
      const matchingJob = findJob(jobs, destination);
      if (matchingJob && matchingJob.id !== job?.id) {
        throw new Error("The application URL belongs to a different saved job. Check the URL assignments in Settings.");
      }
      if (webUrl(destination).origin !== webUrl(start).origin &&
          !await chrome.permissions.contains({ origins: [hostPattern(destination)] })) {
        await report(tabId, { error: "Allow access to the application site to continue.", url: start, jobId: job?.id, destination });
        return;
      }
      const current = await chrome.tabs.get(tabId);
      if (!current.url || jobKey(current.url) !== jobKey(start) || current.pendingUrl) {
        throw new Error("The tab changed. Run autofill again on the job posting.");
      }
      if (job) await chrome.storage.session.set({ [routeKey(tabId)]: { jobId: job.id, url: destination } });
      await chrome.tabs.update(tabId, { url: destination });
      page = await inspect(tabId, destination, start, strict);
    }
    if (!page?.hasForm) throw new Error("Bidbot could not identify this form. Select Collect HTML to review and save its fields, then run Fill application again.");

    let download;
    let downloadNote;
    const source = job?.downloadName ? job : job?.resume ? null : activeDownload;
    const profileName = (profile.fullName || [profile.firstName, profile.lastName].filter(Boolean).join(" "))
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, "").trim();
    const suffix = source?.downloadName.match(/\.[a-z0-9]+$/i)?.[0] || "";
    const uploadName = source?.profileSource && profileName ? profileName + suffix : undefined;
    const archiveName = uploadName ? `${profileName}(old)${suffix}` : undefined;
    if (source) {
      try {
        download = await readDownload(source);
      } catch (error) {
        downloadNote = error.message;
      }
    }
    const selectedResume = source ? download?.file : job?.resume || defaultResume;
    const resume = selectedResume && {
      name: (download && uploadName) || selectedResume.name, type: selectedResume.type,
      bytes: Array.from(new Uint8Array(await selectedResume.arrayBuffer()))
    };
    const target = { tabId, documentIds: [page.documentId] };
    const formScope = jobKey(page.url);
    const siteScope = webUrl(page.url).origin;
    const [formAnswers, siteAnswers, verifiedForm, verifiedSite] = await Promise.all([
      getLearned(formScope), getLearned(siteScope), getLearned(answerScope(page.url, page.step)), getLearned(`verified:${siteScope}`)
    ]);
    const uploadToken = download && crypto.randomUUID();
    const trainingPosting = await postingContext(page.url, page.step);
    const [{ result }] = await chrome.scripting.executeScript({
      target,
      args: [{ url: page.url, step: page.step, profile, resume, strict, layouts: page.layouts, trained: page.trained || {}, posting: trainingPosting, uploadToken, verifiedForm, verifiedSite,
        overrides: { ...formAnswers, ...job?.answers?.[jobKey(page.url)] }, learned: siteAnswers }],
      func: args => globalThis.bidbotForm.fill(args)
    });
    const entry = { ...result, step: page.step, url: page.url, jobId: job?.id, downloadNote };
    if (!uploadToken || !result.attachment) {
      await report(tabId, entry);
      return;
    }
    await report(tabId, { ...entry, downloadNote: "Checking whether the ATS accepted the upload…" });
    const confirmed = await chrome.scripting.executeScript({
      target, args: [uploadToken], func: token => globalThis.bidbotForm.checkUpload(token)
    }).then(([receipt]) => receipt.result, () => false);
    const pending = { name: download.file.name, hash: download.hash, sourceId: source.id, profileSource: Boolean(source.profileSource), archiveName };
    if (confirmed) {
      try {
        await archiveDownload({ ...source, archiveName }, pending);
        await report(tabId, { ...entry, downloadNote: "Upload confirmed. Source moved out of Downloads." });
      } catch (error) {
        await report(tabId, { ...entry, downloadNote: error.message, pending });
      }
    } else {
      await report(tabId, { ...entry, downloadNote: "Confirm the ATS accepted the file before clearing Downloads.", pending });
    }
  } catch (error) {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (tab) await report(tabId, { error: error.message, accessRequired: error.code === "tab-access", url: tab.url });
  } finally {
    running.delete(tabId);
  }
}

chrome.commands.onCommand.addListener((command, tab) => {
  if (command === "fill-application" && tab?.id !== undefined) {
    if (tab.windowId !== undefined) void chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {});
    void run(tab.id);
  }
});

chrome.tabs.onRemoved.addListener(tabId => void chrome.storage.session.remove([routeKey(tabId), reportKey(tabId)]));
chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (change.url && !running.has(tabId)) void chrome.action.setBadgeText({ tabId, text: "" });
});

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id || !sender.url) return false;
  if (message.type === "tab-access-refreshed") return false;
  const page = new URL(sender.url);
  const source = page.searchParams.get("tab");
  if (page.href.split(/[?#]/, 1)[0] !== chrome.runtime.getURL("popup.html") ||
      (source !== null && source !== String(message.tabId))) return false;
  if (message.type === "fill") {
    reply({ started: true });
    void run(message.tabId, message.destination);
  } else if (message.type === "read-verified") {
    readVerified(message.tabId, undefined, message.pick === true).then(async snapshot => {
      if (!snapshot.answers) return snapshot;
      const answers = await unverified(snapshot);
      return { ...snapshot, answers, alreadyVerified: snapshot.answers.length - answers.length };
    })
      .then(reply, error => reply({ error: error.message, accessRequired: error.code === "tab-access" }));
    return true;
  } else if (message.type === "refresh-page") {
    (async () => {
      if (running.has(message.tabId)) throw new Error("Wait for autofill to finish before refreshing.");
      const tab = await chrome.tabs.get(message.tabId);
      const url = applicationTabUrl(tab);
      await chrome.storage.session.remove(reportKey(message.tabId));
      await chrome.action.setBadgeText({ tabId: message.tabId, text: "" });
      const result = await readVerified(message.tabId, undefined, false, true);
      return { url, step: result.step, forms: result.forms || 0 };
    })().then(reply, error => reply({ error: error.message, accessRequired: error.code === "tab-access" }));
    return true;
  } else if (message.type === "collect-fields") {
    readVerified(message.tabId, undefined, message.pick === true, true)
      .then(({ answers, ...preview }) => preview)
      .then(reply, error => reply({ error: error.message, accessRequired: error.code === "tab-access" }));
    return true;
  } else if (message.type === "save-collected-fields") {
    (async () => {
      const preview = message.snapshot;
      if (!preview?.documentId || !Array.isArray(preview.fields)) throw new Error("Collect HTML before saving.");
      const result = await readVerified(message.tabId, preview, false, true);
      const fields = trainingRows(result.fields || []);
      const comparable = rows => rows.map(row => JSON.stringify(row)).sort();
      if (JSON.stringify(comparable(fields)) !== JSON.stringify(comparable(trainingRows(preview.fields)))) {
        throw new Error("The fields or values changed. Collect HTML again before saving.");
      }
      if (!fields.length) throw new Error("Bidbot couldn’t read any trainable fields on this page.");
      const saved = await rememberFields(fields, await postingContext(result.url, result.step));
      return { count: fields.length, saved, confirmed: fields.filter(field => field.saveValue).length,
        forms: result.forms, step: result.step };
    })().then(reply, error => reply({ error: error.message, accessRequired: error.code === "tab-access" }));
    return true;
  } else if (message.type === "save-verified") {
    (async () => {
      if (!Array.isArray(message.selection) || (!message.selection.length && !message.saveLayout) || !message.snapshot?.documentId) {
        throw new Error("Select a layout or at least one verified answer.");
      }
      const { url, step, answers, layouts } = await readVerified(message.tabId, message.snapshot);
      if (!answers) throw new Error("The application layout changed. Review it again before saving.");
      const current = new Map(answers.map(answer => [answer.key, answer]));
      const requested = [...new Map(message.selection.map(({ key, value }) => {
        const answer = current.get(key);
        if (!answer || answerValue(value) !== answerValue(answer.value)) throw new Error("An answer changed. Review the current values again before saving.");
        return [key, answer];
      })).values()];
      const selection = await unverified({ url, step, answers: requested });
      if (layouts?.length) {
        await rememberLayouts(jobKey(url), layouts);
        if (message.reuse) await rememberLayouts(webUrl(url).origin, layouts);
      } else if (message.saveLayout && !selection.length) throw new Error("This form has too few recognizable fields to learn its layout.");
      if (selection.length) await learnAnswers(answerScope(url, step), Object.fromEntries(selection.map(({ key, value, metadata }) => [key, { value, field: metadata }])));
      const reusable = selection.filter(answer => answer.reusable);
      if (message.reuse && reusable.length) {
        await learnAnswers(`verified:${webUrl(url).origin}`, Object.fromEntries(reusable.map(({ key, value, metadata }) => [key, { value, field: metadata }])));
      }
      return { saved: selection.length, layouts: layouts?.length || 0 };
    })().then(reply, error => reply({ error: error.message }));
    return true;
  } else if (message.type === "save-answer") {
    (async () => {
      const key = reportKey(message.tabId);
      const report = (await chrome.storage.session.get(key))[key];
      const tab = await chrome.tabs.get(message.tabId);
      const field = report?.review?.find(field => field.key === message.key && field.canSave);
      const value = field?.multiple && Array.isArray(message.value) ?
        [...new Set(message.value.map(answer => String(answer).trim()).filter(Boolean))] : String(message.value ?? "").trim();
      if (!field?.signature || !value || !tab.url || jobKey(report.url) !== jobKey(tab.url) ||
          (field.multiple ? !Array.isArray(value) || !value.length || value.some(answer => !field.options.includes(answer)) :
            field.options.length && !field.options.includes(value))) {
        throw new Error("The answer or the current form changed. Run autofill again.");
      }
      if (report.step) {
        const [{ result: current }] = await chrome.scripting.executeScript({
          target: { tabId: message.tabId }, func: () => globalThis.bidbotForm?.wizardStep()
        });
        if (current?.number !== report.step.number) throw new Error("The application step changed. Run autofill again on this step.");
      }
      await rememberFields([{ signature: field.signature, context: field.context, value, saveValue: true }],
        await postingContext(report.url, report.step));
      if (!report.step) {
        if (report.jobId) await setJobAnswer(report.jobId, jobKey(report.url), field.key, value);
        else await learnAnswer(jobKey(report.url), field.key, value);
      }
      if (message.reuse && field.reusable && field.learnedKey) await learnAnswer(webUrl(report.url).origin, field.learnedKey, value);
      if (field.confirmedKey) {
        const record = { value, field: field.field };
        await learnAnswer(answerScope(report.url, report.step), field.confirmedKey, record);
        if (message.reuse && field.reusable) await learnAnswer(`verified:${webUrl(report.url).origin}`, field.confirmedKey, record);
      }
    })().then(() => reply({ saved: true }), error => reply({ error: error.message }));
    return true;
  } else if (message.type === "confirm-upload") {
    (async () => {
      const key = reportKey(message.tabId);
      const current = (await chrome.storage.session.get(key))[key];
      const tab = await chrome.tabs.get(message.tabId);
      if (!current?.pending || !tab.url || jobKey(current.url) !== jobKey(tab.url)) {
        throw new Error("Return to the application where you verified the upload.");
      }
      const source = current.pending.profileSource ? await getActiveDownload() :
        (await listJobs()).find(item => item.id === current.jobId);
      if (!source || source.id !== current.pending.sourceId) throw new Error("The linked resume source changed. Run autofill again.");
      await archiveDownload({ ...source, archiveName: current.pending.archiveName }, current.pending);
      await report(message.tabId, { ...current, pending: null, downloadNote: "Source moved out of Downloads." });
    })().then(() => reply({ saved: true }), error => reply({ error: error.message }));
    return true;
  }
  reply({ error: "This command is unavailable. Reload Bidbot, then try again." });
  return false;
});
