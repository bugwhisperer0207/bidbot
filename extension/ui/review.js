import { hostPattern, jobKey } from "../shared/urls.js";
import { llmEnabled, suggestAnswers } from "../ai/suggestions.js";

const source = new URLSearchParams(location.search).get("tab");
const full = source !== null;
const panel = !full && Boolean((await chrome.runtime.getContexts({ contextTypes: ["SIDE_PANEL"], documentUrls: [location.href] })).length);
const panelWindow = panel ? (await chrome.windows.getCurrent()).id : undefined;
let tab = full
  ? await chrome.tabs.get(Number(source)).catch(() => null)
  : (await chrome.tabs.query({ active: true, ...(panel ? { windowId: panelWindow } : { currentWindow: true }) }))[0];
let sourceId = tab?.id;
let tabRevision = 0;
const reportKey = () => `report:${sourceId}`;
const status = document.querySelector("#status");
const siteAccess = document.querySelector("#site-access");
const requestSiteAccess = document.querySelector("#request-site-access");
const summary = document.querySelector("#summary");
const container = document.querySelector("#report");
const fill = document.querySelector("#fill");
const fullReview = document.querySelector("#full-review");
const readVerified = document.querySelector("#read-verified");
const collectHtml = document.querySelector("#collect-html");
const refreshPage = document.querySelector("#refresh-page");
const verifiedReview = document.querySelector("#verified-review");
let sectionsKey;
let reviewCandidates = [];
let suggestionRun;
const answerInputs = new Map();
const aiPanel = document.querySelector("#ai-suggestions");
const suggest = document.querySelector("#generate-suggestions");
const aiStatus = document.querySelector("#suggestion-status");

async function showSuggestions(automatic = false) {
  if (!llmEnabled || suggestionRun || !reviewCandidates.length) return;
  const request = reviewCandidates;
  suggestionRun = request;
  suggest.disabled = true;
  aiStatus.textContent = "Checking for suggestions…";
  try {
    const [{ profile = {} }, { aiProvider }] = await Promise.all([
      chrome.storage.local.get("profile"), chrome.storage.session.get("aiProvider")
    ]);
    if (automatic && !aiProvider && !globalThis.LanguageModel) {
      aiStatus.textContent = "";
      return;
    }
    const proposals = await suggestAnswers(request, profile, aiProvider, automatic);
    if (reviewCandidates !== request) return;
    if (proposals === null) {
      aiStatus.textContent = "";
      return;
    }
    let added = 0;
    for (const [answerKey, proposal] of proposals) {
      const controls = answerInputs.get(answerKey);
      if (!controls || controls.edited || controls.input.value) continue;
      controls.input.value = proposal.value;
      controls.save.textContent = "Verify and save";
      controls.feedback.textContent = proposal.topics?.length ?
        `AI suggestion from saved experience on ${proposal.topics.join(", ")}. Check it before saving.` :
        "AI matched this field to your profile. Verify the value before saving.";
      added++;
    }
    aiStatus.textContent = added ? `${added} AI ${added === 1 ? "suggestion needs" : "suggestions need"} your approval.` :
      "No additional supported answers were suggested.";
  } catch (error) {
    if (reviewCandidates === request) aiStatus.textContent = error.message;
  } finally {
    suggestionRun = null;
    suggest.disabled = false;
    if (reviewCandidates.length && reviewCandidates !== request) void showSuggestions(true);
  }
}

if (full) {
  document.documentElement.className = "review-tab";
  document.title = "Application review · Bidbot";
  document.querySelector("#title").textContent = "Application review";
  fullReview.textContent = "Back to application";
}
if (panel) {
  document.documentElement.className = "review-panel";
  chrome.tabs.onActivated.addListener(({ windowId, tabId }) => {
    if (windowId === panelWindow && tabId !== sourceId) void selectTab(tabId, true);
  });
}

function element(tag, text = "", className = "") {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

function setStatus(text = "", error = false) {
  status.textContent = text;
  status.classList.toggle("is-error", error);
}

async function requestBackground(type, options = {}) {
  const revision = tabRevision;
  let reply;
  try {
    reply = await chrome.runtime.sendMessage({ type, tabId: sourceId, ...options });
  } catch (error) {
    if (revision === tabRevision && !/receiving end does not exist|message (?:port|channel) closed|extension context invalidated/i.test(error.message)) throw error;
  }
  if (revision !== tabRevision) {
    const error = new Error("The active application changed.");
    error.code = "application-changed";
    throw error;
  }
  if (!reply) {
    const error = new Error("Bidbot’s background service didn’t respond. Reload Bidbot, then try again.");
    error.code = "background-unavailable";
    throw error;
  }
  if (reply.error) throw new Error(reply.error);
  return reply;
}

function showRequestError(error, feedback = status) {
  if (error.code === "application-changed") return;
  if (feedback === status) setStatus(error.message, true);
  else feedback.textContent = error.message;
  if (error.code === "background-unavailable") {
    const reload = element("button", "Reload Bidbot", "secondary");
    reload.type = "button";
    reload.addEventListener("click", () => chrome.runtime.reload());
    feedback.append(" ", reload);
  }
}

async function start(destination) {
  const revision = tabRevision;
  setStatus("Checking the application…");
  fill.disabled = true;
  try {
    await requestBackground("fill", { destination });
  } catch (error) {
    showRequestError(error);
    if (revision === tabRevision) fill.disabled = false;
  }
}

function showVerified(snapshot) {
  verifiedReview.replaceChildren(element("h2", "Verify answers"));
  verifiedReview.hidden = false;
  if (snapshot.needsSelection) {
    verifiedReview.append(element("p", "Bidbot couldn’t identify this form. Select any input on the application to teach its layout.", "review-notice"));
    const pick = element("button", "Select a form field");
    pick.addEventListener("click", async () => {
      pick.disabled = true;
      setStatus("Click an input on the application page. Press Escape to cancel.");
      try {
        if (full) await chrome.tabs.update(sourceId, { active: true });
        const reply = await requestBackground("read-verified", { pick: true });
        setStatus();
        showVerified(reply);
      } catch (error) {
        showRequestError(error);
        pick.disabled = false;
      }
    });
    verifiedReview.append(pick);
    return;
  }
  if (snapshot.step) verifiedReview.append(element("p", formatStep(snapshot.step), "hint"));
  verifiedReview.append(element("p", snapshot.answers.length ?
    "Check the values below. Verify saves all of these answers at once." :
    snapshot.alreadyVerified ? "All filled answers on this page are already verified." :
      "There are no filled answers to verify. You can still save the layout.", "hint"));
  const form = element("form");
  const list = element("ul", "", "review-list");
  for (const answer of snapshot.answers) {
    const item = element("li", "", "review-card");
    item.append(element("strong", answer.label));
    if (answer.formLabel) item.append(element("span", answer.formLabel, "hint verified-form"));
    item.append(element("span", Array.isArray(answer.value) ? answer.value.join(" · ") : answer.value, "verified-value"));
    list.append(item);
  }
  const reuse = element("input");
  reuse.type = "checkbox";
  const scope = element("label", "Reuse the form layout and matching approved answers on this ATS site", "check");
  scope.prepend(reuse);
  const save = element("button", "Verify");
  save.hidden = !snapshot.answers.length;
  const cancel = element("button", "Close", "secondary");
  cancel.type = "button";
  cancel.addEventListener("click", () => { verifiedReview.hidden = true; readVerified.focus(); });
  const actions = element("div", "", "actions");
  const saveLayout = element("button", "Save form layout", "secondary");
  saveLayout.type = "button";
  saveLayout.hidden = !snapshot.layouts?.length;
  if (snapshot.layouts?.length > 1) saveLayout.textContent = "Save form layouts";
  actions.append(save, saveLayout, cancel);
  const feedback = element("p", "", "review-notice");
  feedback.setAttribute("role", "status");
  form.append(list, scope, actions, feedback);
  async function persist(layoutOnly) {
    const selection = layoutOnly ? [] : snapshot.answers.map(({ key, value }) => ({ key, value }));
    save.disabled = true;
    saveLayout.disabled = true;
    try {
      const reply = await requestBackground("save-verified", {
        selection, reuse: reuse.checked,
        saveLayout: layoutOnly, snapshot: { url: snapshot.url, documentId: snapshot.documentId, layouts: snapshot.layouts, step: snapshot.step }
      });
      if (!layoutOnly) {
        list.replaceChildren();
        save.hidden = true;
      }
      feedback.textContent = layoutOnly ? (reply.layouts > 1 ? `Saved ${reply.layouts} form layouts.` : "Saved the form layout.") :
        reply.saved ? `Saved ${reply.saved} verified ${reply.saved === 1 ? "answer" : "answers"}.` : "These answers are already verified.";
    } catch (error) {
      showRequestError(error, feedback);
      save.disabled = !snapshot.answers.length;
    } finally {
      saveLayout.disabled = false;
    }
  }
  saveLayout.addEventListener("click", () => persist(true));
  form.addEventListener("submit", event => {
    event.preventDefault();
    void persist(false);
  });
  verifiedReview.append(form);
}

function showCollected(snapshot) {
  verifiedReview.replaceChildren(element("h2", "Collected HTML fields"));
  verifiedReview.hidden = false;
  const step = snapshot.step ? ` on ${formatStep(snapshot.step)}` : "";
  verifiedReview.append(element("p", `${snapshot.fields.length} fields across ${snapshot.forms} ${snapshot.forms === 1 ? "form" : "forms"}${step}. Check the values before saving.`, "hint"));
  const actions = element("div", "", "actions");
  const save = element("button", "Add to database");
  save.disabled = !snapshot.fields.some(field => field.signature);
  const close = element("button", "Close", "secondary");
  close.addEventListener("click", () => { verifiedReview.hidden = true; collectHtml.focus(); });
  actions.append(save, close);
  const feedback = element("p", "", "review-notice");
  feedback.setAttribute("role", "status");
  const list = element("ul", "", "review-list");
  for (const { field, signature, value, saveValue, blocked, formLabel } of snapshot.fields) {
    const item = element("li", "", "review-card");
    item.append(element("strong", field.label || field.name || field.id || "Unlabeled field"));
    if (formLabel) item.append(element("div", formLabel, "hint"));
    const attributes = [field.tag, field.type && `type=${field.type}`, field.name && `name=${field.name}`, field.id && `id=${field.id}`];
    item.append(element("span", attributes.filter(Boolean).join(" · "), "verified-value hint"));
    const options = field.options.map(option => option.label);
    if (options.length) item.append(element("span", `Choices: ${options.join(" · ")}`, "verified-value hint"));
    item.append(element("span", blocked ? "Value hidden" : `Current value: ${Array.isArray(value) ? value.join(" · ") : value ?? "Empty"}`, "verified-value"));
    if (!saveValue) item.append(element("span", signature ? "Only field details will be saved" : "Skipped by training", "hint"));
    list.append(item);
  }
  verifiedReview.append(actions, feedback, list);
  save.addEventListener("click", async () => {
    save.disabled = true;
    feedback.textContent = "Checking and saving fields…";
    try {
      const reply = await requestBackground("save-collected-fields", { snapshot });
      const fields = `${reply.count} ${reply.count === 1 ? "field" : "fields"}`;
      const forms = reply.forms > 1 ? ` across ${reply.forms} forms` : "";
      const confirmed = reply.confirmed ? `${reply.confirmed} field ${reply.confirmed === 1 ? "value is" : "values are"} in the database.` :
        "No field values were saved. Check the preview for empty or skipped values.";
      feedback.textContent = `Learned ${fields}${forms}${step}. Saved ${reply.saved} new ${reply.saved === 1 ? "answer" : "answers"} for matching fields across sites. ${confirmed}`;
    } catch (error) {
      showRequestError(error, feedback);
      save.disabled = false;
    }
  });
}

async function collectCurrentFields(pick = false) {
  collectHtml.disabled = true;
  verifiedReview.hidden = true;
  verifiedReview.replaceChildren();
  setStatus(pick ? "Click an input on the application page. Press Escape to cancel." : "Reading application fields and answers…");
  try {
    if (pick && full) await chrome.tabs.update(sourceId, { active: true });
    const reply = await requestBackground("collect-fields", { pick });
    verifiedReview.replaceChildren();
    verifiedReview.hidden = !reply.needsSelection;
    if (reply.needsSelection) {
      const select = element("button", "Select a form field", "secondary");
      select.addEventListener("click", () => {
        select.disabled = true;
        void collectCurrentFields(true).finally(() => { select.disabled = false; });
      });
      verifiedReview.append(select);
      setStatus("Choose a field so Bidbot can identify the application.");
      return;
    }
    setStatus();
    showCollected(reply);
    verifiedReview.scrollIntoView({ block: "nearest" });
  } catch (error) {
    showRequestError(error);
  } finally {
    collectHtml.disabled = !tab;
  }
}

function reviewField(field) {
  const item = element("li", "", "review-card");
  item.append(element("h3", field.label));
  if (field.formLabel) item.append(element("p", field.formLabel, "hint"));
  item.append(element("p", field.reason));
  if (!field.canSave) return item;

  const form = element("form", "", "review-answer");
  const input = element(field.options.length ? "select" : "textarea");
  input.setAttribute("aria-label", field.label);
  input.required = true;
  if (field.options.length) {
    input.multiple = Boolean(field.multiple);
    if (!field.multiple) {
      const placeholder = element("option", "Choose an answer");
      placeholder.value = "";
      input.append(placeholder);
    } else input.size = Math.min(field.options.length, 5);
    for (const value of new Set(field.options.filter(Boolean))) input.append(element("option", value));
  } else {
    input.rows = 2;
    input.placeholder = "Enter your answer";
  }
  const save = element("button", "Save answer", "secondary");
  const feedback = element("p", "", "answer-feedback");
  feedback.setAttribute("role", "status");
  const scope = element("label", "Prefer this answer for matching questions on this ATS site", "check");
  const reuse = element("input");
  reuse.type = "checkbox";
  scope.prepend(reuse);
  const controls = element("div", "", "review-answer-controls");
  controls.append(input, save);
  form.append(controls);
  if (field.reusable) form.append(scope);
  form.append(feedback);
  if (field.suggestible) {
    const state = { input, save, feedback };
    answerInputs.set(field.key, state);
    input.addEventListener("input", () => { state.edited = true; });
  }
  form.addEventListener("submit", async event => {
    event.preventDefault();
    save.disabled = true;
    try {
      await requestBackground("save-answer", {
        key: field.key,
        value: field.multiple ? [...input.selectedOptions].map(option => option.value) : input.value, reuse: field.reusable && reuse.checked
      });
      feedback.textContent = reuse.checked ? "Saved to the training database and preferred for matching questions on this site." :
        "Saved to the training database. Run autofill again to use it.";
    } catch (error) {
      showRequestError(error, feedback);
    } finally {
      save.disabled = false;
    }
  });
  item.append(form);
  return item;
}

function section(title, items) {
  const block = element("section", "", "review-section");
  const list = element("ul", "", "review-list");
  list.append(...items);
  block.append(element("h2", title), list);
  return block;
}

const upload = element("div", "", "review-upload");
const sections = element("div", "", "review-stack");
container.append(upload, sections);

function showUpload(report) {
  upload.replaceChildren();
  if (report.downloadNote || report.attachment) {
    upload.append(element("p", report.downloadNote || `Resume: ${report.attachment}`, "review-notice"));
  }
  if (!report.pending) return;
  const cleanup = element("button", "Upload confirmed · clear Downloads", "secondary");
  cleanup.addEventListener("click", async () => {
    cleanup.disabled = true;
    try {
      await requestBackground("confirm-upload");
    } catch (error) {
      showRequestError(error);
      cleanup.disabled = false;
    }
  });
  upload.append(cleanup);
}

function render(report) {
  const needsAccess = Boolean(tab && !tab.url);
  const canRequestSite = needsAccess && Boolean(chrome.permissions.addHostAccessRequest);
  siteAccess.hidden = !canRequestSite;
  fill.disabled = !tab || needsAccess || Boolean(report?.running);
  readVerified.disabled = fill.disabled;
  collectHtml.disabled = fill.disabled;
  fullReview.disabled = !tab;
  refreshPage.disabled = (!tab && !panel) || Boolean(report?.running);
  const site = document.querySelector("#site");
  const url = report?.url || tab?.url || "";
  site.textContent = /^https?:\/\//.test(url) ? new URL(url).hostname : "";
  site.hidden = !site.textContent;
  summary.hidden = !report || needsAccess || Boolean(report.running || report.error || report.refreshed);
  const step = document.querySelector("#application-step");
  const details = [report?.step && formatStep(report.step), report?.forms > 1 && `${report.forms} application forms`].filter(Boolean);
  step.hidden = !details.length;
  step.textContent = details.join(" · ");
  if (summary.hidden) {
    aiPanel.hidden = true;
    aiStatus.textContent = "";
    reviewCandidates = [];
    answerInputs.clear();
    upload.replaceChildren();
    sections.replaceChildren();
    sectionsKey = undefined;
    if (!tab) {
      setStatus("The application tab is closed.");
    } else if (needsAccess) {
      setStatus(canRequestSite ? "Allow Bidbot on this site to use it in new tabs." :
        "Click Bidbot’s toolbar icon on the application page to give it access to this tab.");
    } else if (report?.refreshed) {
      setStatus(report.forms ? `Detected ${report.forms} application ${report.forms === 1 ? "form" : "forms"}. Ready to fill.` :
        "Open the application form or dialog, then refresh again.");
    } else if (!report) {
      setStatus("Open a posting or application form and select Fill application.");
    } else if (report.running) {
      setStatus("Checking the application…");
    } else {
      setStatus(report.error, true);
      if (report.destination) {
        const target = new URL(report.destination);
        const allow = element("button", "Allow access and fill");
        upload.append(element("p", target.origin), allow);
        allow.addEventListener("click", async () => {
          try {
            if (await chrome.permissions.request({ origins: [hostPattern(report.destination)] })) {
              await start(report.destination);
            } else {
              setStatus("Site access was declined.", true);
            }
          } catch (error) {
            setStatus(error.message, true);
          }
        });
      }
    }
    return;
  }
  document.querySelector("#filled-count").textContent = report.filled;
  document.querySelector("#kept-count").textContent = report.kept;
  const count = document.querySelector("#review-count");
  const needsReview = report.review;
  count.textContent = needsReview.length;
  count.parentElement.toggleAttribute("data-pending", needsReview.length > 0);
  setStatus(needsReview.length || report.drafts.length ? "" : "Review the completed application before submitting.");
  showUpload(report);

  const nextKey = JSON.stringify([report.url, report.review, report.drafts]);
  if (nextKey === sectionsKey) return;
  sectionsKey = nextKey;
  sections.replaceChildren();
  answerInputs.clear();
  reviewCandidates = llmEnabled ? report.review.filter(field => field.suggestible) : [];
  aiPanel.hidden = !reviewCandidates.length;
  aiStatus.textContent = "";
  if (needsReview.length) sections.append(section("Fields to review", needsReview.map(reviewField)));
  if (report.drafts.length) {
    const cards = report.drafts.map(draft => {
      const item = element("li", "", "review-card");
      item.append(element("h3", draft.label), element("p", draft.value, "draft-value"));
      return item;
    });
    sections.append(section("Draft answers", cards));
  }
  if (reviewCandidates.length) void showSuggestions(true);
}

function formatStep(step) {
  return step.total >= step.number ? `${step.label} of ${step.total}` : step.label;
}

function samePage(report) {
  try {
    return report && jobKey(report.url) === jobKey(tab.url);
  } catch {
    return false;
  }
}

function clearPreview() {
  verifiedReview.hidden = true;
  verifiedReview.replaceChildren();
}

async function syncTabAccess() {
  if (sourceId === undefined) return;
  const revision = tabRevision;
  const current = await chrome.tabs.get(sourceId).catch(() => null);
  if (revision !== tabRevision || !current || current.url === tab?.url) return;
  tab = current;
  render();
}

async function selectTab(id, restoreReport) {
  const revision = ++tabRevision;
  sourceId = id;
  tab = null;
  clearPreview();
  render();
  const current = id === undefined ? null : await chrome.tabs.get(id).catch(() => null);
  if (revision !== tabRevision) return;
  tab = current;
  render();
  if (!restoreReport || !tab) return;
  const key = reportKey();
  const report = (await chrome.storage.session.get(key))[key];
  if (revision === tabRevision && samePage(report)) render(report);
}

fill.addEventListener("click", () => start());
requestSiteAccess.addEventListener("click", async () => {
  const revision = tabRevision;
  const tabId = sourceId;
  requestSiteAccess.disabled = true;
  try {
    await chrome.permissions.addHostAccessRequest({ tabId });
    if (revision === tabRevision && !tab?.url) {
      setStatus("Approve Bidbot’s site access request in Chrome’s toolbar, then select Fill application.");
    }
  } catch {
    if (revision === tabRevision) setStatus("Chrome could not request ongoing access. Click Bidbot’s toolbar icon to use it on this tab.", true);
  } finally {
    requestSiteAccess.disabled = false;
  }
});
collectHtml.addEventListener("click", () => collectCurrentFields());
refreshPage.addEventListener("click", async () => {
  refreshPage.disabled = true;
  try {
    if (panel) {
      const [active] = await chrome.tabs.query({ active: true, windowId: panelWindow });
      if (active && active.id !== sourceId) await selectTab(active.id, false);
    }
    tab = await chrome.tabs.get(sourceId);
    if (!tab.url) {
      render();
      return;
    }
    verifiedReview.hidden = true;
    verifiedReview.replaceChildren();
    const result = await requestBackground("refresh-page");
    render({ ...result, refreshed: true });
  } catch (error) {
    showRequestError(error);
  } finally {
    refreshPage.disabled = !tab && !panel;
  }
});
suggest.addEventListener("click", () => showSuggestions());
readVerified.addEventListener("click", async () => {
  readVerified.disabled = true;
  try {
    const snapshot = await requestBackground("read-verified");
    showVerified(snapshot);
    verifiedReview.scrollIntoView({ block: "nearest" });
  } catch (error) {
    showRequestError(error);
  } finally {
    readVerified.disabled = !tab;
  }
});
document.querySelector("#settings").addEventListener("click", () => chrome.runtime.openOptionsPage());
fullReview.addEventListener("click", async () => {
  try {
    if (full) {
      await chrome.tabs.update(sourceId, { active: true });
      await chrome.windows.update(tab.windowId, { focused: true });
    } else {
      const url = new URL(chrome.runtime.getURL("popup.html"));
      url.searchParams.set("tab", sourceId);
      await chrome.tabs.create({ url: url.href });
    }
  } catch (error) {
    setStatus(error.message, true);
  }
});
chrome.storage.onChanged.addListener((changes, area) => {
  const updated = changes[reportKey()];
  if (area !== "session" || !updated || !tab) return;
  const report = updated.newValue;
  if (samePage(report) || report?.error || !report) render(report);
});
chrome.runtime.onMessage.addListener((message, sender) => {
  if (sender.id !== chrome.runtime.id || message.type !== "tab-access-refreshed" || message.tabId !== sourceId) return;
  void syncTabAccess();
});
chrome.permissions.onAdded.addListener(() => { void syncTabAccess(); });
chrome.permissions.onRemoved.addListener(() => { void syncTabAccess(); });
chrome.tabs.onUpdated.addListener((id, change, current) => {
  if (id !== sourceId || (!change.url && change.status !== "loading" && change.status !== "complete")) return;
  const navigated = Boolean(change.url || change.status === "loading");
  const urlChanged = tab?.url !== current.url;
  if (navigated) {
    tabRevision++;
    clearPreview();
  }
  tab = current;
  if (navigated || urlChanged) render();
});
chrome.tabs.onRemoved.addListener(id => {
  if (id !== sourceId) return;
  void selectTab(undefined, false);
});
const key = reportKey();
const initialRevision = tabRevision;
const report = (await chrome.storage.session.get(key))[key];
if (initialRevision === tabRevision) render(samePage(report) ? report : undefined);
