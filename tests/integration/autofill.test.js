import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { chromium } from "playwright-core";
import { createApplicationServer } from "../fixtures/application-server.js";

test("Chromium trains unfamiliar forms, verifies answers, and fills saved applications", { timeout: 120000 }, async t => {
  const folder = await mkdtemp(join(tmpdir(), "bidbot-"));
  let context;
  let server;
  t.after(async () => {
    await context?.close();
    if (server) {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    }
    await rm(folder, { recursive: true, force: true, maxRetries: 3 });
  });
  const extension = join(folder, "extension");
  await cp(fileURLToPath(new URL("../../extension", import.meta.url)), extension, {
    recursive: true,
    filter: source => !source.endsWith("local-profile.json")
  });
  await writeFile(join(extension, "local-profile.json"), JSON.stringify({
    profile: {
      street: "100 Example Street",
      summary: "I maintain deployment automation.",
      workHistory: [{ employer: "Example Company", title: "Engineer", start: "2024-04", end: "" }],
      education: [{ institution: "Example University", end: "2016-05" }],
      evidence: [{ skill: "Ansible Tower", text: "I maintained Tower templates." },
        { skill: "F5 LTM", text: "I automated F5 LTM virtual servers." }]
    },
    resume: { name: "default.pdf", type: "application/pdf", base64: Buffer.from("%PDF-1.7 default").toString("base64") }
  }));
  const manifestPath = join(extension, "manifest.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  manifest.host_permissions = ["http://127.0.0.1/*", "http://localhost/*"];
  await writeFile(manifestPath, JSON.stringify(manifest));
  server = createApplicationServer();
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  context = await chromium.launchPersistentContext(join(folder, "profile"), {
    channel: "chromium",
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`]
  });
  context.setDefaultTimeout(7000);
  const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
  await worker.evaluate(() => new Promise((resolve, reject) => {
    const open = indexedDB.open("bidbot", 3);
    open.onupgradeneeded = () => {
      const db = open.result;
      db.createObjectStore("jobs", { keyPath: "id" });
      db.createObjectStore("resumeArchive", { keyPath: "id" });
      const preferences = db.createObjectStore("preferences");
      preferences.put({ obsolete: { value: "Old training" } }, "trainedFields");
      preferences.put([{ anchors: ["email"] }], "layouts:https://example.test");
      preferences.put([{ anchors: ["team"] }], "layouts:https://example.test/apply");
      preferences.put({ team: { value: "Engineering" } }, "answers:verified:https://example.test");
    };
    open.onerror = () => reject(open.error);
    open.onsuccess = () => { open.result.close(); resolve(); };
  }));
  const base = worker.url().replace(/\/background\.js$/, "");
  const settings = await context.newPage();
  await settings.goto(`${base}/options.html`);
  await settings.getByText("Saved for autofill: default.pdf").waitFor();
  assert.equal(await settings.getByRole("button", { name: "Connect OpenAI for this session" }).isVisible(), false);
  assert.deepEqual(await settings.evaluate(() => new Promise((resolve, reject) => {
    const open = indexedDB.open("bidbot");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const transaction = db.transaction("preferences");
      const store = transaction.objectStore("preferences");
      const old = store.get("trainedFields");
      const current = store.get("trainingAnswersJson");
      const keys = store.getAllKeys();
      const answers = store.get("answers:verified:https://example.test");
      transaction.oncomplete = () => {
        db.close();
        resolve([old.result ?? null, current.result, keys.result.filter(key => key.startsWith("layouts:")), answers.result]);
      };
    };
  })), [null, "{}", [], { team: { value: "Engineering" } }]);
  assert.equal(await settings.locator("#shortcut").textContent(), "Alt+Shift+J");
  await settings.getByLabel("First name", { exact: true }).fill("Ada");
  await settings.getByLabel("Last name").fill("Example");
  await settings.getByLabel("Email").fill("ada@example.test");
  await settings.getByLabel("Phone").fill("+15550100100");
  await settings.getByLabel("LinkedIn URL").fill("https://www.linkedin.com/in/example");
  await settings.getByLabel("Country").fill("United States");
  await settings.getByLabel("City").fill("Seattle");
  await settings.getByLabel("State or province").fill("Washington");
  await settings.getByLabel("Target annual base salary (USD)").fill("120000");
  await settings.getByRole("button", { name: "Add experience" }).click();
  await settings.getByLabel("Topic").last().fill("JavaScript");
  await settings.getByLabel("Experience facts").last().fill("I maintained a browser app\nI wrote integration tests.");
  await settings.getByRole("button", { name: "Save profile" }).click();
  await settings.getByText("Profile saved.").waitFor();
  await settings.getByLabel("Posting URL").fill(`${origin}/job/42`);
  await settings.locator('#job [name=resume]').setInputFiles({
    name: "role-42.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7 fixture")
  });
  await settings.getByRole("button", { name: "Save job" }).click();
  await settings.getByText("Job saved.").waitFor();

  const posting = await context.newPage();
  await posting.goto(`${origin}/job/42?utm_source=email`);
  const { id: tabId } = await worker.evaluate(async url => (await chrome.tabs.query({})).find(tab => tab.url === url), posting.url());
  const popup = await context.newPage();
  await popup.setViewportSize({ width: 464, height: 580 });
  await popup.addInitScript(id => {
    const get = chrome.tabs.get.bind(chrome.tabs);
    chrome.tabs.query = async () => [await get(id)];
    window.modelCalls = 0;
    const fetchPage = window.fetch.bind(window);
    window.fetch = (url, ...args) => {
      if (String(url).startsWith("https://api.openai.com/")) {
        window.modelCalls++;
        throw new Error("Unexpected OpenAI call");
      }
      return fetchPage(url, ...args);
    };
    Object.defineProperty(window, "LanguageModel", { value: {
      availability: async () => { window.modelCalls++; return "available"; },
      create: async () => { window.modelCalls++; throw new Error("Unexpected on-device model call"); }
    }});
  }, tabId);
  await popup.goto(`${base}/popup.html`);
  await popup.getByRole("button", { name: "Fill application" }).click();
  await popup.getByRole("heading", { name: "Fields to review" }).waitFor();
  assert.equal(await popup.locator("html").evaluate(root => root.offsetWidth), 464);
  assert.equal(await popup.locator("html").evaluate(root => root.scrollWidth), 464);
  assert.equal(posting.url(), `${origin}/apply/42`);
  for (const [name, value] of Object.entries({
    first: "Ada", email: "ada@example.test", salary: "band-2", competition: "", city: "Seattle",
    street: "100 Example Street", employer: "Example Company", school: "Example University", graduation: "2016",
    headline: "Engineer", summary: "I maintain deployment automation.", tower: "I maintained Tower templates.",
    f5: "I automated F5 LTM virtual servers.", years: ""
  })) {
    assert.equal(await posting.locator(`[name=${name}]`).inputValue(), value, name);
  }
  assert.equal(await posting.locator('[name=resume]').evaluate(input => input.files[0]?.name), "role-42.pdf");
  assert.equal(await posting.getByRole("combobox", { name: "Country" }).innerText(), "United States");
  assert.equal(await posting.locator('[name=javascript]').inputValue(), "I maintained a browser app. I wrote integration tests.");
  assert.equal(await posting.locator('input[type=checkbox]').isChecked(), false);
  assert.equal(await posting.locator("body").getAttribute("data-submitted"), null);
  for (const [label, name] of [["Are you a US citizen?", "citizen"], ["Are you available for a 6 month contract", "contract"]]) {
    assert.equal(await posting.locator(`input[name=${name}]:checked`).count(), 0);
    const review = popup.getByRole("listitem").filter({ hasText: label });
    await review.getByRole("combobox").selectOption("YES");
    await review.getByRole("button", { name: "Save answer" }).click();
    await review.getByText("Saved to the training database.", { exact: false }).waitFor();
  }

  const [fullReview] = await Promise.all([
    context.waitForEvent("page"),
    popup.getByRole("button", { name: "Open full review" }).click()
  ]);
  await fullReview.getByRole("heading", { name: "Application review" }).waitFor();
  await fullReview.getByRole("heading", { name: "Draft answers" }).waitFor();
  assert.equal(await fullReview.locator("#review-count").textContent(), await popup.locator("#review-count").textContent());
  await fullReview.setViewportSize({ width: 360, height: 750 });
  assert.equal(await fullReview.locator("html").evaluate(root => root.scrollWidth), 360);
  const competition = fullReview.getByRole("listitem").filter({ hasText: "expected level of competition" });
  await competition.getByRole("combobox").selectOption("100000");
  await competition.getByRole("button", { name: "Save answer" }).click();
  await competition.getByText("Saved to the training database.", { exact: false }).waitFor();
  const shift = popup.getByRole("listitem").filter({ hasText: "Shift preference" });
  await shift.getByRole("combobox").selectOption("Night");
  await shift.getByRole("checkbox", { name: "Prefer this answer for matching questions on this ATS site" }).check();
  await shift.getByRole("button", { name: "Save answer" }).click();
  await shift.getByText("Saved to the training database and preferred for matching questions on this site.").waitFor();
  await popup.getByRole("button", { name: "Fill application" }).click();
  await popup.locator("#filled-count").getByText("4", { exact: true }).waitFor();
  assert.equal(await posting.locator('[name=competition]').inputValue(), "100000");
  assert.equal(await posting.getByRole("radio", { name: "Night" }).isChecked(), true);
  assert.equal(await posting.locator('input[name=citizen]:checked').inputValue(), "true");
  assert.equal(await posting.locator('input[name=contract]:checked').inputValue(), "true");
  await fullReview.close();

  await posting.goto(`${origin}/apply/999`);
  await popup.reload();
  await popup.getByRole("button", { name: "Fill application" }).click();
  await popup.getByRole("heading", { name: "Fields to review" }).waitFor();
  assert.equal(await posting.locator('[name=resume]').evaluate(input => input.files[0]?.name), "default.pdf");
  assert.equal(await posting.locator('[name=competition]').inputValue(), "100000");
  assert.equal(await posting.getByRole("radio", { name: "Night" }).isChecked(), true);
  assert.equal(await posting.locator('[name=years]').inputValue(), "");
  assert.equal(await posting.locator("body").getAttribute("data-submitted"), null);

  await posting.goto(`${origin}/greenhouse`);
  await popup.reload();
  await popup.getByRole("button", { name: "Fill application" }).click();
  await popup.getByRole("heading", { name: "Fields to review" }).waitFor();
  for (const [selector, value] of Object.entries({
    "#first_name": "Ada", "[name='candidate[last_name]']": "Example",
    "#preferred_name": "", "#email": "already@example.test", "#phone": "+15550100100",
    "#question_123": "https://www.linkedin.com/in/example", "#question_124": ""
  })) assert.equal(await posting.locator(selector).inputValue(), value, selector);
  assert.equal(await posting.locator(".select__single-value").allTextContents().then(values => values.join(" | ")),
    "United States | Seattle, Washington, United States");
  assert.equal(await posting.locator("#resume").evaluate(input => input.files[0]?.name), "default.pdf");
  await popup.getByText("Do you have seven years of data engineering experience? *", { exact: true }).waitFor();

  await posting.locator("#preferred_name").fill("Ace");
  await posting.locator("#question_124").press("ArrowDown");
  await posting.getByRole("option", { name: "No" }).click();
  await popup.getByRole("button", { name: "Review filled answers" }).click();
  await popup.getByRole("heading", { name: "Verify answers" }).waitFor();
  const verifiedList = popup.locator("#verified-review .review-list li");
  const saveVerified = popup.getByRole("button", { name: "Verify", exact: true });
  const collectHtml = popup.getByRole("button", { name: "Collect HTML", exact: true });
  const addToDatabase = popup.getByRole("button", { name: "Add to database", exact: true });
  await popup.evaluate(() => {
    const sendMessage = chrome.runtime.sendMessage.bind(chrome.runtime);
    chrome.runtime.sendMessage = message => {
      if (message.type !== "collect-fields") return sendMessage(message);
      chrome.runtime.sendMessage = sendMessage;
      return Promise.resolve(undefined);
    };
  });
  await collectHtml.click();
  await popup.getByText("Bidbot’s background service didn’t respond.", { exact: false }).waitFor();
  assert.equal(await popup.getByRole("button", { name: "Reload Bidbot" }).isVisible(), true);
  assert.equal(await addToDatabase.isVisible(), false);
  const collectAndSave = async () => {
    await collectHtml.click();
    await addToDatabase.click();
  };
  await popup.getByRole("button", { name: "Review filled answers" }).click();
  await verifiedList.filter({ hasText: /preferred_name.*Ace/i }).waitFor();
  await verifiedList.filter({ hasText: /seven years.*No/i }).waitFor();
  assert.equal(await popup.getByRole("button", { name: /Save form layout/i, includeHidden: true }).count(), 0);
  assert.equal(await popup.getByRole("checkbox", { name: "Reuse verified answers on this ATS site" }).isVisible(), true);
  const greenhouseCount = await verifiedList.count();
  await posting.locator("#preferred_name").fill("Changed");
  await saveVerified.click();
  await popup.getByText("An answer changed.", { exact: false }).waitFor();
  await posting.locator("#preferred_name").fill("Ace");
  await saveVerified.click();
  await popup.getByText(`Saved ${greenhouseCount} verified answers.`, { exact: true }).waitFor();
  const storedLayouts = () => settings.evaluate(async () => {
    const { useStore } = await import("./storage/indexed-db.js");
    const keys = await useStore("preferences", "readonly", store => store.getAllKeys());
    return keys.filter(key => key.startsWith("layouts:"));
  });
  assert.deepEqual(await storedLayouts(), []);
  await popup.getByRole("button", { name: "Review filled answers" }).click();
  await popup.getByText("All filled answers on this page are already verified.").waitFor();
  assert.equal(await saveVerified.isVisible(), false);
  assert.equal(await popup.getByRole("checkbox", { name: "Reuse verified answers on this ATS site" }).count(), 0);
  await posting.locator("#preferred_name").fill("Ace Jr");
  await popup.getByRole("button", { name: "Review filled answers" }).click();
  await verifiedList.filter({ hasText: /preferred_name.*Ace Jr/i }).waitFor();
  assert.equal(await verifiedList.count(), 1);
  await posting.reload();
  await popup.reload();
  await popup.getByRole("button", { name: "Fill application" }).click();
  await popup.locator("#filled-count").getByText("9", { exact: true }).waitFor();
  assert.equal(await posting.locator("#preferred_name").inputValue(), "Ace");
  assert.equal(await posting.locator("#question_124").evaluate(input =>
    input.parentElement.querySelector(".select__single-value").textContent), "No");

  await popup.getByRole("heading", { name: "Active government clearances. Check all that apply." }).waitFor();
  assert.equal(await popup.getByRole("heading", { name: "Secret", exact: true }).count(), 0);
  await posting.getByLabel("Secret", { exact: true }).check();
  await posting.getByLabel("Other", { exact: true }).check();
  await collectAndSave();
  await popup.getByText(/Saved \d+ new answers for matching fields/).waitFor();
  await posting.goto(`${origin}/greenhouse/another-job`);
  await popup.reload();
  await popup.getByRole("button", { name: "Fill application" }).click();
  await popup.locator("#summary").waitFor();
  assert.equal(await posting.locator("#question_900").evaluate(input =>
    input.parentElement.querySelector(".select__single-value")?.textContent), "No");
  assert.equal(await posting.getByLabel("None", { exact: true }).isChecked(), false);
  assert.equal(await posting.getByLabel("Secret", { exact: true }).isChecked(), true);
  assert.equal(await posting.getByLabel("Other", { exact: true }).isChecked(), true);

  await posting.goto(`${origin}/picker`);
  await popup.reload();
  await posting.getByLabel("Primary discipline").fill("Design");
  await posting.getByLabel("Secondary discipline").fill("Research");
  await collectHtml.click();
  await popup.getByRole("button", { name: "Select a form field" }).click();
  await posting.locator("[data-bidbot-picker]").waitFor();
  await posting.getByLabel("Primary discipline").click();
  await verifiedList.filter({ hasText: /Secondary discipline.*Research/ }).waitFor();
  await addToDatabase.click();
  await popup.getByText(/Saved 2 new answers for matching fields/).waitFor();
  await posting.reload();
  await popup.reload();
  await popup.getByRole("button", { name: "Fill application" }).click();
  await popup.locator("#filled-count").getByText("2", { exact: true }).waitFor();
  assert.equal(await posting.getByLabel("Primary discipline").inputValue(), "Design");
  assert.equal(await posting.getByLabel("Secondary discipline").inputValue(), "Research");
  assert.deepEqual(await storedLayouts(), []);

  await posting.goto(`${origin}/portal/#/jobs/123`);
  await posting.getByRole("button", { name: "Apply now" }).click();
  await popup.getByRole("button", { name: "Refresh", exact: true }).click();
  await popup.getByText("Detected 1 application form. Ready to fill.").waitFor();
  assert.equal(await posting.locator('[data-test="first"]').inputValue(), "");
  await popup.getByRole("button", { name: "Fill application" }).click();
  await popup.locator("#filled-count").getByText("5", { exact: true }).waitFor();
  assert.equal(await posting.locator('[data-test="first"]').inputValue(), "Ada");
  assert.equal(await posting.locator('[data-test="last"]').inputValue(), "Example");
  assert.notEqual(await posting.locator('[data-test="email"]').inputValue(), "");
  assert.equal(await posting.locator('[type=tel]').inputValue(), "+15550100100");
  assert.equal(await posting.locator('[type=file]').evaluate(input => input.files[0]?.name), "default.pdf");
  assert.equal(await posting.locator('[name=first_name]').inputValue(), "");
  assert.equal(await posting.getByRole("checkbox").isChecked(), false);

  await settings.evaluate(async () => {
    const { setDownloadFolder } = await import("./storage/resumes.js");
    const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle("test-downloads", { create: true });
    for (const name of ["confirmed.pdf", "unconfirmed.pdf"]) {
      const file = await folder.getFileHandle(name, { create: true });
      const writable = await file.createWritable();
      await writable.write(`%PDF-1.7 ${name}`);
      await writable.close();
    }
    await setDownloadFolder(folder);
  });
  await settings.reload();
  const isolatedFolder = async () => settings.evaluate(async () => {
    const { getDownloadFolder, listResumeArchive } = await import("./storage/resumes.js");
    const folder = await getDownloadFolder();
    const files = [];
    for await (const name of folder.keys()) files.push(name);
    const archived = await listResumeArchive();
    return { files, archive: await Promise.all(archived.map(item => item.file.text())) };
  });
  for (const [route, filename, message] of [
    ["apply/verified?receipt=1", "confirmed.pdf", "Upload confirmed. Source moved out of Downloads."],
    ["apply/unverified", "unconfirmed.pdf", "Confirm the ATS accepted the file before clearing Downloads."]
  ]) {
    const url = `${origin}/${route}`;
    await settings.getByLabel("Posting URL").fill(url);
    await settings.getByLabel("Resume filename in Downloads").fill(filename);
    await settings.getByRole("button", { name: "Save job" }).click();
    await settings.getByText("Job saved.").waitFor();
    await posting.goto(url);
    await popup.reload();
    await popup.getByRole("button", { name: "Fill application" }).click();
    await popup.getByText(message, { exact: true }).waitFor({ timeout: 12000 });
    assert.equal(await posting.locator('[name=resume]').evaluate(input => input.files[0]?.name), filename);
  }
  assert.deepEqual(await isolatedFolder(), {
    files: ["unconfirmed.pdf"],
    archive: ["%PDF-1.7 confirmed.pdf"]
  });

  await settings.evaluate(async () => {
    const { getDownloadFolder, setActiveDownload } = await import("./storage/resumes.js");
    const handle = await (await getDownloadFolder()).getFileHandle("Ada Example1.pdf", { create: true });
    const stream = await handle.createWritable();
    await stream.write("%PDF-1.7 active");
    await stream.close();
    await setActiveDownload({ id: "active", downloadName: handle.name, downloadHandle: handle, profileSource: true });
  });
  await posting.goto(`${origin}/ashby?receipt=1`);
  await popup.reload();
  await popup.getByRole("button", { name: "Fill application" }).click();
  await popup.getByText("Upload confirmed. Source moved out of Downloads.", { exact: true }).waitFor({ timeout: 12000 });
  assert.equal(await posting.locator("#resume").evaluate(input => input.files[0]?.name), "Ada Example.pdf");
  await popup.locator("#application-step").getByText("2 application forms", { exact: true }).waitFor();
  assert.equal(await posting.locator("#decline-veteran").isChecked(), false);
  await popup.getByRole("heading", { name: "Fields to review" }).waitFor();
  await popup.getByRole("heading", { name: "Veteran Status" }).waitFor();
  for (const label of ["Are you open to travel?", "Office Location", "When can you start?"]) {
    await popup.getByRole("heading", { name: label, exact: true }).waitFor();
  }
  await posting.getByRole("button", { name: "Yes", exact: true }).click();
  await posting.locator("#austin").check();
  await posting.locator("#phoenix").check();
  await posting.locator("#week").check();
  await posting.locator("#decline-veteran").check();
  await popup.getByRole("button", { name: "Review filled answers" }).click();
  for (const label of [/open to travel.*Yes/i, /Office Location.*Austin.*Phoenix/i, /When can you start.*One week/i, /Veteran Status.*Decline/i]) {
    await verifiedList.filter({ hasText: label }).waitFor();
  }
  const ashbyCount = await verifiedList.count();
  await saveVerified.click();
  await popup.getByText(`Saved ${ashbyCount} verified answers.`, { exact: true }).waitFor();
  await posting.reload();
  await popup.reload();
  await popup.getByRole("button", { name: "Fill application" }).click();
  await popup.getByRole("heading", { name: "Resume", exact: true }).waitFor();
  assert.equal(await posting.getByRole("button", { name: "Yes", exact: true }).getAttribute("aria-pressed"), "true");
  assert.equal(await posting.locator("#austin").isChecked(), true);
  assert.equal(await posting.locator("#phoenix").isChecked(), true);
  assert.equal(await posting.locator("#remote").isChecked(), false);
  assert.equal(await posting.locator("#week").isChecked(), true);
  assert.equal(await posting.locator("#decline-veteran").isChecked(), true);
  assert.equal(await settings.evaluate(async () => {
    const { listResumeArchive } = await import("./storage/resumes.js");
    return (await listResumeArchive()).some(({ file }) => file.name === "Ada Example(old).pdf");
  }), true);

  await posting.goto(`${origin}/unknown/one`);
  await popup.reload();
  await popup.getByRole("button", { name: "Fill application" }).click();
  await popup.getByText("Bidbot could not identify this form.", { exact: false }).waitFor();
  await collectAndSave();
  await popup.getByText("Learned 3 fields", { exact: false }).waitFor();
  await popup.evaluate(() => chrome.storage.session.set({ aiProvider: { apiKey: "test-only", model: "test-only" } }));
  await popup.getByRole("button", { name: "Fill application" }).click();
  const municipality = popup.getByRole("textbox", { name: "primary_municipality" });
  await municipality.waitFor();
  assert.equal(await posting.getByLabel("First name").inputValue(), "Ada");
  assert.equal(await posting.locator("[name=primary_municipality]").inputValue(), "");
  assert.equal(await municipality.inputValue(), "");
  assert.equal(await popup.getByRole("button", { name: "Suggest answers with AI" }).isVisible(), false);
  await municipality.fill("Seattle");
  await popup.getByRole("checkbox", { name: "Prefer this answer for matching questions on this ATS site" }).check();
  await popup.getByRole("button", { name: "Save answer", exact: true }).click();
  await popup.getByText("Saved to the training database and preferred for matching questions on this site.", { exact: true }).waitFor();
  assert.equal(await popup.evaluate(() => window.modelCalls), 0);

  await posting.goto(`${origin}/unknown/two`);
  await popup.reload();
  await popup.getByRole("button", { name: "Fill application" }).click();
  await popup.locator("#filled-count").getByText("3", { exact: true }).waitFor();
  assert.equal(await posting.getByLabel("First name").inputValue(), "Ada");
  assert.equal(await posting.locator("[name=primary_municipality]").inputValue(), "Seattle");
  assert.equal(await popup.evaluate(() => window.modelCalls), 0);

  await posting.goto(`${origin}/careers/jobs/example/apply/session`);
  await popup.reload();
  const filled = popup.getByRole("button", { name: "Review filled answers" });
  const save = saveVerified;
  await collectAndSave();
  await popup.getByText("Learned 2 fields on Page 3 of 7", { exact: false }).waitFor();
  await posting.locator('[name=citizen][value=yes]').check();
  await posting.locator('[name=clearance][value=no]').check();
  await filled.click();
  await popup.getByRole("heading", { name: "Verify answers" }).waitFor();
  // The previously trained "YES" matches the current "Yes" label.
  assert.equal(await verifiedList.filter({ hasText: /Are you a US citizen/i }).count(), 0);
  await verifiedList.filter({ hasText: /currently hold a security clearance.*No/i }).waitFor();
  await save.click();
  await popup.getByText("Saved 1 verified answer.", { exact: true }).waitFor();

  await posting.getByRole("button", { name: "Continue", exact: true }).click();
  await collectAndSave();
  await popup.getByText("Learned 1 field on Page 4 of 7", { exact: false }).waitFor();
  await posting.locator('[name=clearance][value=yes]').check();
  await filled.click();
  await verifiedList.filter({ hasText: /currently hold a security clearance.*Yes/i }).waitFor();
  await save.click();
  await popup.getByText("Saved 1 verified answer.", { exact: true }).waitFor();

  await posting.getByRole("button", { name: "Back", exact: true }).click();
  await popup.getByRole("button", { name: "Fill application" }).click();
  await popup.locator("#application-step").getByText("Page 3 of 7", { exact: true }).waitFor();
  await popup.locator("#filled-count").getByText("2", { exact: true }).waitFor();
  assert.equal(await posting.locator('[name=citizen]:checked').inputValue(), "yes");
  assert.equal(await posting.locator('[name=clearance]:checked').inputValue(), "no");
  await posting.getByRole("button", { name: "Continue", exact: true }).click();
  await popup.getByRole("button", { name: "Fill application" }).click();
  await popup.locator("#application-step").getByText("Page 4 of 7", { exact: true }).waitFor();
  await popup.locator("#filled-count").getByText("1", { exact: true }).waitFor();
  assert.equal(await posting.locator('[name=clearance]:checked').inputValue(), "yes");

  await posting.goto(`${origin}/apply/split-forms`);
  await popup.reload();
  await collectAndSave();
  await popup.getByText("Learned 6 fields across 2 forms", { exact: false }).waitFor();
  await popup.getByRole("button", { name: "Fill application" }).click();
  await popup.locator("#application-step").getByText("2 application forms", { exact: true }).waitFor();
  await popup.locator("#filled-count").getByText("4", { exact: true }).waitFor();
  assert.equal(await posting.locator("[form=candidate]").inputValue(), "Example");
  assert.notEqual(await posting.locator("#details [name=phone]").inputValue(), "");
  assert.equal(await posting.locator("#newsletter-email").inputValue(), "");

  await posting.locator("#candidate [name=team_preference]").fill("Infrastructure");
  await posting.locator("#details [name=team_preference]").fill("Platform");
  await collectAndSave();
  await popup.getByText(/Saved \d+ new answers for matching fields/).waitFor();
  await collectAndSave();
  await popup.getByText(/Saved 0 new answers for matching fields/).waitFor();
  await popup.getByRole("button", { name: "Review filled answers" }).click();
  await verifiedList.filter({ hasText: /Team preference.*Infrastructure/ }).waitFor();
  await verifiedList.filter({ hasText: /Team preference.*Platform/ }).waitFor();
  await saveVerified.click();
  await popup.getByText("Saved 2 verified answers.", { exact: true }).waitFor();
  await posting.reload();
  await popup.reload();
  await popup.getByRole("button", { name: "Fill application" }).click();
  await popup.locator("#filled-count").getByText("6", { exact: true }).waitFor();
  assert.equal(await posting.locator("#candidate [name=team_preference]").inputValue(), "Infrastructure");
  assert.equal(await posting.locator("#details [name=team_preference]").inputValue(), "Platform");
  assert.equal(await posting.locator("#newsletter-email").inputValue(), "");

  await posting.goto(`${origin}/unknown/forms`);
  await popup.reload();
  await posting.getByLabel("Team preference").fill("Operations");
  await posting.getByLabel("Office preference").fill("Seattle");
  await posting.getByLabel("Search").fill("Ignore me");
  const knowsOperations = () => settings.evaluate(async () => {
    const { getTrainedFields } = await import("./storage/training.js");
    return (await getTrainedFields())["team preference"]?.text.includes("Operations") ?? false;
  });
  await collectHtml.click();
  await popup.getByRole("heading", { name: "Collected HTML fields" }).waitFor();
  await verifiedList.filter({ hasText: /Team preference.*name=team_preference.*Current value: Operations/ }).waitFor();
  assert.equal(await knowsOperations(), false);
  await posting.getByLabel("Team preference").fill("New value");
  await addToDatabase.click();
  await popup.getByText("The fields or values changed. Collect HTML again before saving.").waitFor();
  assert.equal(await knowsOperations(), false);
  await posting.getByLabel("Team preference").fill("Operations");
  await collectAndSave();
  await popup.getByText(/Saved 2 new answers for matching fields/).waitFor();
  assert.equal(await knowsOperations(), true);
  await popup.getByText("Learned 2 fields across 2 forms. Saved 2 new answers", { exact: false }).waitFor();
  const savedTraining = await settings.evaluate(async () => {
    const { getTrainedFields } = await import("./storage/training.js");
    const questions = await getTrainedFields();
    return [questions["team preference"], questions["office preference"]];
  });
  assert.deepEqual(savedTraining, [{ text: ["Infrastructure", "Platform", "Operations"] }, { text: ["Seattle"] }]);

  await posting.goto(`${origin.replace("127.0.0.1", "localhost")}/unknown/matching-forms`);
  await popup.reload();
  await popup.getByRole("button", { name: "Fill application" }).click();
  await popup.getByText("Multiple saved answers fit this question.", { exact: false }).waitFor();
  assert.equal(await posting.getByLabel("Team preference").inputValue(), "");
  assert.equal(await posting.getByLabel("Preferred office").inputValue(), "Seattle");
  assert.equal(await posting.getByLabel("Billing office").inputValue(), "");
  assert.equal(await posting.getByLabel("Search").inputValue(), "");
  await filled.click();
  await popup.getByText("All filled answers on this page are already verified.").waitFor();

  await posting.goto(`${origin}/ashby-essay/source`);
  await popup.reload();
  const fillApplication = popup.getByRole("button", { name: "Fill application" });
  await fillApplication.click();
  await popup.locator("#filled-count").getByText("2", { exact: true }).waitFor();
  await collectHtml.click();
  await verifiedList.filter({ hasText: /Tell us about something you built.*Current value: Empty/ }).waitFor();
  await posting.getByLabel("Tell us about something you built").fill("An example project.");
  await posting.getByLabel("What do you optimize for in life?").fill("Learning");
  await popup.evaluate(() => {
    const send = chrome.runtime.sendMessage.bind(chrome.runtime);
    chrome.runtime.sendMessage = async message => {
      if (message.type === "collect-fields") await new Promise(resolve => setTimeout(resolve, 500));
      return send(message);
    };
  });
  await collectHtml.click();
  assert.equal(await addToDatabase.isVisible(), false);
  await verifiedList.filter({ hasText: /Tell us about something you built.*Current value: An example project\./ }).waitFor();
  await addToDatabase.click();
  await popup.getByText(/Learned 5 fields\. Saved \d+ new answers/).waitFor();
  await posting.reload();
  await fillApplication.click();
  await popup.locator("#filled-count").getByText("4", { exact: true }).waitFor();
  assert.equal(await posting.getByLabel("Tell us about something you built").inputValue(), "An example project.");
  assert.equal(await posting.getByLabel("What do you optimize for in life?").inputValue(), "Learning");
  await posting.goto(`${origin.replace("127.0.0.1", "localhost")}/ashby-essay/target`);
  await popup.reload();
  await fillApplication.click();
  await popup.locator("#filled-count").getByText("4", { exact: true }).waitFor();
  assert.equal(await posting.getByLabel("Tell us about something you built").inputValue(), "An example project.");
  assert.equal(await posting.getByLabel("What do you optimize for in life?").inputValue(), "Learning");
  assert.equal(await posting.getByLabel("Anything else?").inputValue(), "");

  await settings.evaluate(() => {
    window.showSaveFilePicker = async ({ suggestedName }) => (await navigator.storage.getDirectory())
      .getFileHandle(suggestedName, { create: true });
  });
  await settings.getByRole("button", { name: "Link training JSON" }).click();
  await settings.getByText("Training data is saved to bidbot-training.json.").waitFor();
  assert.equal(await settings.evaluate(async () => {
    const { getTrainingFile } = await import("./storage/training.js");
    const database = JSON.parse(await (await (await getTrainingFile()).getFile()).text());
    return database.questions["tell us about something you built"].textarea[0];
  }), "An example project.");

  await posting.goto(`${origin}/ashby-essay/source`);
  await popup.reload();
  await posting.getByLabel("Tell us about something you built").fill("My revised project answer.");
  await collectAndSave();
  await popup.getByText(/Saved 1 new answer for matching fields/).waitFor();
  await posting.reload();
  await fillApplication.click();
  await popup.getByText("Multiple saved answers fit this question.", { exact: false }).waitFor();
  assert.equal(await posting.getByLabel("Tell us about something you built").inputValue(), "");
  assert.deepEqual(await settings.evaluate(async () => {
    const { getTrainingFile } = await import("./storage/training.js");
    const database = JSON.parse(await (await (await getTrainingFile()).getFile()).text());
    return { version: database.version,
      answers: database.questions["tell us about something you built"].textarea };
  }), { version: 3, answers: ["An example project.", "My revised project answer."] });
  await posting.goto(`${origin.replace("127.0.0.1", "localhost")}/ashby-essay/target`);
  await popup.reload();
  await fillApplication.click();
  await popup.getByText("Multiple saved answers fit this question.", { exact: false }).waitFor();
  assert.equal(await posting.getByLabel("What do you optimize for in life?").inputValue(), "Learning");

  await settings.getByRole("button", { name: "Update the database manually" }).click();
  await settings.getByLabel("Find a question").fill("something you built");
  const editor = settings.locator("#training-editor");
  const answer = editor.getByRole("textbox", { name: /^Answer 2/ });
  assert.equal(await answer.inputValue(), "My revised project answer.");
  await answer.fill("Edited in Bidbot Settings.");
  await editor.getByRole("button", { name: "Save database" }).click();
  await editor.getByText("Saved 1 answer to the training database.").waitFor();
  assert.deepEqual(await settings.evaluate(async () => {
    const { getTrainingFile } = await import("./storage/training.js");
    const database = JSON.parse(await (await (await getTrainingFile()).getFile()).text());
    return database.questions["tell us about something you built"].textarea;
  }), ["An example project.", "Edited in Bidbot Settings."]);
  await posting.goto(`${origin}/ashby-essay/source`);
  await popup.reload();
  await fillApplication.click();
  await popup.getByText("Multiple saved answers fit this question.", { exact: false }).waitFor();
  assert.equal(await posting.getByLabel("Tell us about something you built").inputValue(), "");

  await posting.goto(`${origin}/greenhouse/disclosure/source`);
  await popup.reload();
  const disclosureChoices = { gender: "Decline", hispanic_ethnicity: "No", race: "Decline", veteran_status: "Decline" };
  await fillApplication.click();
  await popup.getByRole("heading", { name: "Fields to review" }).waitFor();
  const genderReview = popup.locator("#report .review-card").filter({ has: popup.getByRole("heading", { name: "Gender", exact: true }) });
  await genderReview.getByRole("combobox", { name: "Gender" }).selectOption({ label: "Decline" });
  await genderReview.getByRole("button", { name: "Save answer" }).click();
  await genderReview.getByText("Saved to the training database.", { exact: false }).waitFor();
  assert.deepEqual(await settings.evaluate(async () => {
    const { getTrainingFile } = await import("./storage/training.js");
    const database = JSON.parse(await (await (await getTrainingFile()).getFile()).text());
    return database.questions.gender.custom;
  }), ["Decline"]);
  assert.equal(await popup.getByRole("heading", { name: "Optional self-identification" }).count(), 0);
  for (const [id, choice] of Object.entries(disclosureChoices)) {
    await posting.locator(`#${id}`).press("ArrowDown");
    await posting.getByRole("option", { name: choice, exact: true }).click();
  }
  await collectHtml.click();
  await verifiedList.filter({ hasText: /Veteran Status.*Current value: Decline/ }).waitFor();
  assert.equal(await verifiedList.filter({ hasText: "Answer will be saved for this posting only" }).count(), 0);
  await addToDatabase.click();
  await popup.getByText(/Saved \d+ new answers for matching fields/).waitFor();
  assert.deepEqual(await settings.evaluate(async () => {
    const { getTrainedFields } = await import("./storage/training.js");
    const trained = await getTrainedFields();
    return ["gender", "are you hispanic/latino", "please identify your race", "veteran status"]
      .filter(question => trained[question]?.custom?.length).sort();
  }), ["are you hispanic/latino", "gender", "please identify your race", "veteran status"]);
  await posting.reload();
  await popup.reload();
  await fillApplication.click();
  const expectDisclosureSelections = async () => {
    for (const [id, answer] of Object.entries(disclosureChoices)) {
      await posting.locator(`#${id}`).locator("..").locator(".select__single-value").getByText(answer, { exact: true }).waitFor();
    }
  };
  await expectDisclosureSelections();
  await posting.goto(`${origin}/greenhouse/disclosure/other-job`);
  await popup.reload();
  await fillApplication.click();
  await expectDisclosureSelections();

  // A text answer should work with new controls and opaque option values on another host.
  await posting.goto(`${origin}/typed/text`);
  await popup.reload();
  await posting.getByRole("textbox").fill("Male");
  await collectAndSave();
  await popup.getByText(/Saved 1 new answer for matching fields/).waitFor();
  for (const variant of ["man", "male", "select", "text"]) {
    await posting.goto(`${origin.replace("127.0.0.1", "localhost")}/typed/${variant}`);
    await popup.reload();
    await fillApplication.click();
    await popup.locator("#filled-count").getByText("1", { exact: true }).waitFor();
    if (variant === "text") {
      assert.equal(await posting.getByRole("textbox").inputValue(), "Male");
    } else if (variant === "select") {
      assert.equal(await posting.getByRole("combobox").inputValue(), "2");
      assert.equal(await posting.getByLabel("New question").inputValue(), "");
      await popup.getByRole("heading", { name: "New question" }).waitFor();
    } else {
      assert.equal(await posting.locator(":checked").inputValue(), variant === "man" ? "y" : "25");
      await collectAndSave();
      await popup.getByText(/Saved 1 new answer for matching fields/).waitFor();
    }
  }
  assert.deepEqual(await settings.evaluate(async () => {
    const { getTrainingFile } = await import("./storage/training.js");
    const db = JSON.parse(await (await (await getTrainingFile()).getFile()).text());
    return db.questions["what is your gender"];
  }), { text: ["Male"], radio: ["Man", "Male"] });

  await posting.goto(`${origin}/native-controls`);
  await popup.reload();
  await posting.locator("[name=origin]").selectOption("0");
  await posting.locator("[name=schedule]").selectOption("Late");
  await posting.locator("[name=teams]").selectOption(["b", "c"]);
  await collectHtml.click();
  await verifiedList.filter({ hasText: /Recruiting source.*type=select-one.*Current value: Job board/ }).waitFor();
  await verifiedList.filter({ hasText: /Teams of interest.*type=select-multiple.*Engineering.*Support/ }).waitFor();
  await addToDatabase.click();
  await popup.getByText(/Saved 3 new answers for matching fields/).waitFor();
  assert.deepEqual(await settings.evaluate(async () => {
    const { getTrainingFile } = await import("./storage/training.js");
    const db = JSON.parse(await (await (await getTrainingFile()).getFile()).text());
    return [db.questions["recruiting source"], db.questions["teams of interest"]];
  }), [{ "select-one": ["Job board"] }, { "select-multiple": [["Engineering", "Support"]] }]);
  await posting.reload();
  await popup.reload();
  await fillApplication.click();
  await popup.locator("#filled-count").getByText("3", { exact: true }).waitFor();
  assert.deepEqual(await posting.evaluate(() => [...new FormData(document.querySelector("form"))]),
    [["origin", "0"], ["schedule", "Late"], ["teams", "b"], ["teams", "c"]]);
  assert.deepEqual(await posting.evaluate(() => changes),
    ["origin-input", "origin-change", "schedule-input", "schedule-change", "teams-input", "teams-change"]);
  await filled.click();
  await popup.getByText("All filled answers on this page are already verified.").waitFor();

  const nextPosting = await context.newPage();
  await nextPosting.goto(`${origin}/apply/next-tab`);
  const nextTabId = await worker.evaluate(async url => (await chrome.tabs.query({})).find(tab => tab.url === url).id, nextPosting.url());
  const panel = await context.newPage();
  await panel.addInitScript(({ firstTab, protectedTab }) => {
    const getTab = chrome.tabs.get.bind(chrome.tabs);
    chrome.runtime.getContexts = async () => [{ contextType: "SIDE_PANEL" }];
    chrome.tabs.query = async () => [await chrome.tabs.get(firstTab)];
    chrome.tabs.get = async id => {
      const tab = await getTab(id);
      if (id === protectedTab && !window.siteAccessAllowed) delete tab.url;
      return tab;
    };
    chrome.permissions.addHostAccessRequest = async request => { window.requestedSiteAccess = request; };
    chrome.permissions.onAdded.addListener = callback => {
      window.approveSiteAccess = () => { window.siteAccessAllowed = true; callback(); };
    };
  }, { firstTab: tabId, protectedTab: nextTabId });
  await panel.goto(`${base}/popup.html`);
  const panelFill = panel.getByRole("button", { name: "Fill application" });
  await panel.evaluate(async ({ oldTabId, oldUrl }) => {
    await chrome.storage.session.set({ [`report:${oldTabId}`]: { running: true, url: oldUrl } });
    window.panelStayedOpen = true;
  }, { oldTabId: tabId, oldUrl: posting.url() });
  await panel.locator("#fill:disabled").waitFor();
  await panel.evaluate(async id => { await chrome.tabs.update(id, { active: true }); }, nextTabId);
  const requestSiteAccess = panel.getByRole("button", { name: "Request access to this site" });
  await requestSiteAccess.click();
  await panel.getByText("Approve Bidbot’s site access request", { exact: false }).waitFor();
  assert.deepEqual(await panel.evaluate(() => window.requestedSiteAccess), { tabId: nextTabId });
  assert.equal(await panelFill.isEnabled(), false);
  await panel.evaluate(() => window.approveSiteAccess());
  await requestSiteAccess.waitFor({ state: "hidden" });
  await panelFill.click();
  await nextPosting.locator('[name=first]').waitFor();
  await panel.getByRole("heading", { name: "Fields to review" }).waitFor();
  assert.equal(await nextPosting.locator('[name=first]').inputValue(), "Ada");
  assert.equal(await panel.evaluate(() => window.panelStayedOpen), true);
});
