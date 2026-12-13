import assert from "node:assert/strict";
import { createServer } from "node:http";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { chromium } from "playwright-core";
import "../extension/answers.js";
import { applicationTabUrl, findJob, jobKey } from "../extension/model.js";

const { resolve, trainedAnswer } = globalThis.bidbotAnswers;
const question = (label, options, kind = "select") => ({ label, options, kind, key: "question" });
const profile = { salary: "120000" };

test("Chrome withholding a tab URL gets an access message, and ADP session tokens stay out of saved keys", () => {
  assert.throws(() => applicationTabUrl({ id: 17 }), { code: "tab-access", message: /toolbar icon/ });
  const page = "https://myjobs.adp.com/example/cx/app?reqId=123";
  const live = `${page}&myJobsToken=session-token`;
  assert.equal(applicationTabUrl({ url: live }), live);
  assert.equal(jobKey(live), page);
  assert.notEqual(jobKey(`https://example.test/jobs?myJobsToken=part-of-identity`), "https://example.test/jobs");
});

test("contact metadata is used without treating question IDs or generic tags as answers", () => {
  const candidate = { firstName: "Ada", lastName: "Example", email: "ada@example.test", country: "United States",
    city: "Atlanta", region: "Georgia", regionCode: "GA" };
  assert.equal(resolve({ ...question("", [], "text"), id: "first_name", autocomplete: "given-name" }, candidate, {}).value, "Ada");
  assert.equal(resolve({ ...question("", [], "text"), name: "applicant[lastName]" }, candidate, {}).value, "Example");
  assert.equal(resolve({ ...question("", [], "text"), id: "preferred_name" }, candidate, {}).value, undefined);
  assert.ok(resolve({ ...question("What is your supervisor's email?", [], "text"), id: "email" }, candidate, {}).reason);
  assert.equal(resolve({ ...question("Attach", [], "file"), id: "resume" }, candidate, {}).resume, true);
  assert.ok(resolve({ ...question("Attach", [], "file"), id: "cover_letter" }, candidate, {}).reason);
  assert.equal(resolve(question("Location (City)", ["Atlanta, Texas, United States", "Atlanta, Georgia, United States"], "custom"),
    candidate, {}).value, "Atlanta, Georgia, United States");
  assert.ok(resolve(question("Do you have seven years of data engineering experience?", ["Yes", "No"], "custom"), candidate, {}).reason);
});

test("dropdown values are interpreted only after matching the question", () => {
  assert.deepEqual(resolve(question("Desired annual salary (USD)", ["100000", "120000"]), profile, {}), {
    value: "120000"
  });
  assert.ok(resolve(question("What is the expected level of competition?", ["100000", "120000"]), profile, {}).reason);
  assert.ok(resolve(question("Desired annual total compensation (USD)", ["120000"]), profile, {}).reason);
  assert.ok(resolve(question("Desired salary", ["120000"]), profile, {}).reason);
  assert.ok(resolve(question("Desired annual salary (CAD)", ["120000"]), { ...profile, assumeSalaryUnits: true }, {}).reason);
  assert.ok(resolve(question("Desired annual salary (USD)", ["100–120k", "120–140k"]), profile, {}).reason);
  assert.equal(resolve(question("Desired annual salary (USD)", ["90,000–125k"]), profile, {}).value, "90,000–125k");
  assert.equal(resolve(question("Desired annual salary (USD)", [], "number"), profile, {}).value, "120000");
  assert.equal(resolve(question("Desired annual salary (USD)", [], "text"), profile, {}).value, "120000");
  assert.equal(resolve(question("What is the expected level of competition?", ["100000", "120000"]), profile,
    { question: "100000" }).value, "100000");
});

test("trained answers use the form context and available choices to resolve variants", () => {
  const entry = { answers: [
    { value: "Infrastructure", context: { form: "department" } },
    { value: "Platform", context: { form: "assignment" } }
  ] };
  assert.deepEqual(trainedAnswer(entry, { form: "assignment" }), { value: "Platform" });
  assert.deepEqual(trainedAnswer(entry, {}), { ambiguous: true });
  assert.deepEqual(trainedAnswer(entry, {}, ["Platform", "Other"]), { value: "Platform" });
  const disclosure = { answers: [{ value: "Decline", context: {}, posting: "job-one", postingOnly: true }] };
  assert.deepEqual(trainedAnswer(disclosure, {}, [], "job-one"), { value: "Decline" });
  assert.deepEqual(trainedAnswer(disclosure, {}, [], "job-two"), { value: "Decline" });
});

test("job URLs retain job identifiers and reject ambiguous resume assignments", () => {
  const root = "https://example.test/jobs";
  assert.equal(jobKey(`${root}/?utm_source=email&job=42`), `${root}?job=42`);
  assert.notEqual(jobKey(`${root}#job-one`), jobKey(`${root}#job-two`));
  const jobs = [
    { id: "one", posting: `${root}?job=42`, application: `${root}/apply?job=42` },
    { id: "two", posting: `${root}?job=43` }
  ];
  assert.equal(findJob(jobs, `${root}?job=42&gclid=123`).id, "one");
  assert.equal(findJob(jobs, jobs[0].application).id, "one");
  assert.equal(findJob(jobs, `${root}?job=44`), undefined);
  assert.throws(() => findJob([...jobs, { posting: jobs[0].application }], jobs[0].application), /Multiple saved jobs/);
});

const form = `<!doctype html>
<main>
  <h1>Job application</h1>
  <form data-ui="application-form">
    <label>First name<input name="first" required></label>
    <label>Email<input name="email" type="email" required></label>
    <label>Street address<input name="street" required></label>
    <label>Current employer<input name="employer" required></label>
    <label>School name<input name="school" required></label>
    <label>Graduation year<input name="graduation" type="number" required></label>
    <label>Headline<input name="headline" required></label>
    <label>Summary<textarea name="summary" required></textarea></label>
    <div data-role="illustrated-input">
      <span id="resume-label">Resume</span>
      <label for="resume" id="resume-action">Choose file</label>
      <input id="resume" name="resume" data-ui="resume" type="file" aria-labelledby="resume-label resume-action" accept=".pdf" required hidden>
      <p role="status" id="upload-status"></p>
    </div>
    <label>Desired annual salary (USD)
      <select name="salary" required>
        <option value="">Select</option><option value="band-1">USD 90,000 – 110,000</option>
        <option value="band-2">USD 110,001 – 130,000</option>
      </select>
    </label>
    <label>What is the expected level of competition?
      <select name="competition" required>
        <option value="">Select</option><option value="120000">120000</option><option value="100000">100000</option>
      </select>
    </label>
    <label id="country">Country</label>
    <button type="button" role="combobox" aria-labelledby="country" aria-expanded="false"
        aria-required="true" aria-controls="countries">Choose</button>
    <ul role="listbox" id="countries" hidden>
      <li role="option">United States</li><li role="option">Canada</li>
    </ul>
    <fieldset>
      <legend>Shift preference</legend>
      <label><input type="radio" name="shift" value="day" required>Day</label>
      <label><input type="radio" name="shift" value="night">Night</label>
    </fieldset>
    <span id="citizen-label">Are you a US citizen?</span>
    <fieldset role="radiogroup" aria-labelledby="citizen-label">
      <div role="radio" aria-checked="false"><label><input aria-hidden="true" style="display:none" type="radio" name="citizen" required value="true">YES</label></div>
      <div role="radio" aria-checked="false"><label><input aria-hidden="true" style="display:none" type="radio" name="citizen" required value="false">NO</label></div>
    </fieldset>
    <span id="contract-label">Are you available for a 6 month contract</span>
    <fieldset role="radiogroup" aria-labelledby="contract-label">
      <div role="radio" aria-checked="false"><label><input aria-hidden="true" style="display:none" type="radio" name="contract" required value="true">YES</label></div>
      <div role="radio" aria-checked="false"><label><input aria-hidden="true" style="display:none" type="radio" name="contract" required value="false">NO</label></div>
    </fieldset>
    <label>Describe your experience with JavaScript<textarea name="javascript" required></textarea></label>
    <label>Describe your experience with Tower, AWX or AAP?<textarea name="tower" required></textarea></label>
    <label>Please describe your F5 BIG-IP LTM experience?<textarea name="f5" required></textarea></label>
    <label>How many years of Ansible experience do you have?<textarea name="years" required></textarea></label>
    <label><input type="checkbox" required>I certify that my answers are accurate</label>
    <button type="submit">Submit application</button>
  </form>
</main>
<script>
  document.querySelector('form').addEventListener('submit', event => {
    event.preventDefault();
    document.body.dataset.submitted = 'yes';
  });
  document.querySelector('[name=salary]').addEventListener('change', () => {
    setTimeout(() => {
      if (document.querySelector('[name=city]')) return;
      const label = document.createElement('label');
      label.innerHTML = 'City<input name="city" required>';
      document.querySelector('form').append(label);
    }, 80);
  });
  document.querySelector('[name=resume]').addEventListener('change', event => {
    if (!location.search.includes('receipt=1')) return;
    const name = event.target.files[0]?.name;
    if (name) setTimeout(() => {
      document.querySelector('#upload-status').textContent = name + ' uploaded successfully';
    }, 650);
  });
  const combo = document.querySelector('[role=combobox]');
  const list = document.querySelector('[role=listbox]');
  combo.addEventListener('click', () => {
    list.hidden = !list.hidden;
    combo.setAttribute('aria-expanded', String(!list.hidden));
  });
  list.addEventListener('click', event => {
    combo.textContent = event.target.textContent;
    combo.setAttribute('aria-expanded', 'false');
    event.target.setAttribute('aria-selected', 'true');
    list.hidden = true;
  });
</script>`;

const greenhouse = `<!doctype html>
<main>
  <h1>Senior Data Engineer</h1>
  <div><h2>Apply for this job</h2></div>
  <form id="application-form">
    <input id="first_name" autocomplete="given-name" aria-required="true">
    <input name="candidate[last_name]" aria-required="true">
    <input id="preferred_name">
    <input id="email" autocomplete="email" value="already@example.test" aria-required="true">
    <input id="phone" type="tel" aria-required="true">
    <label for="country">Country *</label>
    <div class="select__control"><input id="country" role="combobox" aria-expanded="false" aria-required="true"></div>
    <label for="candidate-location">Location (City) *</label>
    <div class="select__control"><input id="candidate-location" role="combobox" aria-expanded="false" aria-required="true"></div>
    <button type="button">Attach</button><label for="resume" hidden>Attach</label>
    <input id="resume" type="file" hidden accept=".pdf">
    <label for="question_123">LinkedIn Profile *</label><input id="question_123" aria-required="true">
    <label for="question_124">Do you have seven years of data engineering experience? *</label>
    <div class="select__control"><input id="question_124" role="combobox" aria-expanded="false" aria-required="true"></div>
    <fieldset aria-required="true">
      <legend>Active government clearances. Check all that apply.</legend>
      <input id="clearance-none" type="checkbox" name="question_125[]" required aria-describedby="clearance-error">
      <label for="clearance-none">None</label>
      <input id="clearance-secret" type="checkbox" name="question_125[]" required aria-describedby="clearance-error">
      <label for="clearance-secret">Secret</label>
      <input id="clearance-other" type="checkbox" name="question_125[]" required aria-describedby="clearance-error">
      <label for="clearance-other">Other</label>
      <div id="clearance-error"></div>
    </fieldset>
  </form>
</main>
<script>
  for (const [id, options] of Object.entries({
    country: ["United States", "Canada"],
    "candidate-location": ["Seattle, Washington, United States", "Seattle, Ontario, Canada"],
    question_124: ["Yes", "No"],
    gender: ["Woman", "Decline"], hispanic_ethnicity: ["Yes", "No"],
    race: ["Option A", "Decline"], veteran_status: ["Protected veteran", "Decline"]
  })) {
    const input = document.getElementById(id);
    if (!input) continue;
    const reset = () => {
      input.setAttribute("aria-expanded", "false");
      input.removeAttribute("aria-controls");
      document.getElementById(id + "-listbox")?.remove();
    };
    const open = () => {
      reset();
      const list = document.createElement("div");
      list.id = id + "-listbox";
      list.setAttribute("role", "listbox");
      input.setAttribute("aria-expanded", "true");
      input.setAttribute("aria-controls", list.id);
      const values = id === "candidate-location" && input.value !== "Seattle" ? [] : options;
      for (const value of values) {
        const option = document.createElement("div");
        option.setAttribute("role", "option");
        option.textContent = value;
        option.addEventListener("click", () => {
          const selected = document.createElement("span");
          selected.className = "select__single-value";
          selected.textContent = value;
          input.before(selected);
          input.value = "";
          reset();
        });
        list.append(option);
      }
      input.parentElement.append(list);
    };
    input.addEventListener("input", open);
    input.addEventListener(id === "question_124" ? "keyup" : "keydown", event => {
      if (event.code === "ArrowDown") open();
      if (event.key === "Escape") reset();
    });
  }
</script>`;

const ashby = `<!doctype html>
<main class="ashby-job-posting-right-pane"><div class="ashby-application-form-container">
  <label for="name">Name</label><input id="name" required>
  <label for="email">Email</label><input id="email" type="email" required>
  <label for="resume">Resume</label><div><input id="resume" type="file" required><p role="status" id="receipt"></p></div>
  <div class="ashby-application-form-field-entry">
    <label class="_required_test ashby-application-form-question-title" for="travel">Are you open to travel?</label>
    <div class="ashby-application-form-input-yesno">
      <button type="button" aria-pressed="false" data-option="yes">Yes</button>
      <button type="button" aria-pressed="false" data-option="no">No</button>
      <input type="checkbox" name="travel" hidden>
    </div>
  </div>
  <fieldset class="ashby-application-form-input-checkbox-group">
    <label class="_required_test ashby-application-form-question-title" for="office">Office Location</label>
    <input type="checkbox" id="austin"><label for="austin">Austin</label>
    <input type="checkbox" id="phoenix"><label for="phoenix">Phoenix</label>
    <input type="checkbox" id="remote"><label for="remote">Remote</label>
  </fieldset>
  <fieldset class="ashby-application-form-input-radio-group">
    <label class="_required_test ashby-application-form-question-title" for="start">When can you start?</label>
    <input type="radio" name="start" id="week"><label for="week">One week</label>
    <input type="radio" name="start" id="month"><label for="month">One month</label>
  </fieldset>
</div>
<div class="ashby-application-form-container"><h2>Voluntary survey</h2>
  <fieldset class="ashby-application-form-input-radio-group">
    <label class="ashby-application-form-question-title" for="survey">Veteran Status</label>
    <input type="radio" name="veteran" id="decline-veteran"><label for="decline-veteran">Decline to self-identify</label>
  </fieldset>
</div></main>
<script>
  for (const button of document.querySelectorAll("[data-option]")) button.addEventListener("click", () => {
    for (const choice of button.parentElement.querySelectorAll("button")) choice.setAttribute("aria-pressed", String(choice === button));
  });
  document.querySelector("#resume").addEventListener("change", event => {
    const name = event.target.files[0]?.name;
    if (name && location.search.includes("receipt=1")) {
      document.querySelector("#receipt").textContent = name + " uploaded successfully";
    }
  });
</script>`;

test("Chromium trains unfamiliar forms, verifies answers, and fills saved applications", { timeout: 90000 }, async t => {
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
  await cp(fileURLToPath(new URL("../extension", import.meta.url)), extension, {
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
  server = createServer((request, response) => {
    response.setHeader("content-type", "text/html; charset=utf-8");
    if (request.url === "/portal/") {
      response.end(`<!doctype html><title>Candidate Portal</title><main>
        <form><h2>Job application</h2><label>First name<input name="first_name"></label>
          <label>Email<input name="email" type="email"></label></form>
        <button id="open" onclick="document.querySelector('#dialog').hidden = false">Apply now</button>
        <div id="dialog" hidden><div class="modal-header-hc">My Application</div>
          <div class="modal-body-main">
            <div><label>First Name *</label><input data-test="first" required></div>
            <div><label>Last Name *</label><input data-test="last" required></div>
            <div><label>Email *</label><input data-test="email" required><label>Invalid email</label></div>
            <div><label>Phone</label><div><div><input type="tel" value="+1"></div></div></div>
            <label><input type="checkbox">I consent to receive employment-related text messages</label>
            <div><label>Upload Your Resume *</label><div class="jd-dropzone"><input type="file" hidden></div></div>
          </div></div></main>`);
      return;
    }
    if (request.url === "/apply/split-forms") {
      response.end(`<!doctype html><title>Example posting</title><main>
        <div><form id="candidate"><h2>Job application</h2>
          <label>First name<input name="first_name" required></label>
          <label>Email<input name="email" required type="email"></label>
          <label>Team preference<input name="team_preference" required></label></form></div>
        <div><form id="details"><h2>Additional details</h2>
          <label>Phone<input name="phone" required type="tel"></label>
          <label>Team preference<input name="team_preference" required></label></form></div>
        <label>Last name<input name="last_name" form="candidate" required></label>
        <form action="/subscribe"><label>Email<input id="newsletter-email" type="email"></label>
          <button type="submit">Subscribe</button></form>
      </main>`);
      return;
    }
    if (request.url === "/unknown/forms" || request.url === "/unknown/matching-forms") {
      const matching = request.url === "/unknown/matching-forms";
      response.end(`<!doctype html><title>Details</title><main>
        <form><h2>Department</h2><label>Team preference<input name="${matching ? "team_982" : "team_preference"}" required></label></form>
        <form><h2>Assignment</h2><label>Office preference<input name="${matching ? "office_982" : "office"}" required></label></form>
        ${matching ? '<form><label>Billing office<input name="office" required></label></form>' : ''}
        <form action="/search"><label>Search<input name="q"></label><button type="submit">Search</button></form>
      </main>`);
      return;
    }
    if (request.url.startsWith("/ashby-essay/")) {
      const suffix = request.url.endsWith("/source") ? "source" : "target";
      response.end(`<!doctype html><main class="ashby-job-posting-right-pane">
        <form class="ashby-application-form-container">
          <label>Name<input name="_systemfield_name" required></label>
          <label>Email<input name="_systemfield_email" type="email" required></label>
          <fieldset><legend>${suffix} screening</legend>
            <label for="project-${suffix}">Tell us about something you built</label>
            <textarea id="project-${suffix}" name="question-${suffix}"></textarea>
            <label for="goal-${suffix}">What do you optimize for in life?</label>
            <textarea id="goal-${suffix}" name="goal-${suffix}"></textarea>
            <label for="empty-${suffix}">Anything else?</label>
            <textarea id="empty-${suffix}"></textarea>
          </fieldset>
        </form></main>`);
      return;
    }
    if (request.url.startsWith("/unknown/")) {
      const id = request.url === "/unknown/one" ? "session-form-1" : "session-form-2";
      response.end(`<!doctype html><title>Candidate details</title><main><form id="${id}">
        <label>First name<input name="first_name" required></label><label>Email<input type="email" required></label>
        <input name="primary_municipality" required></form></main>`);
      return;
    }
    if (request.url.startsWith("/careers/jobs/example/apply/")) {
      response.end(`<!doctype html><title>Job application</title><main><h1>Example Job Application</h1>
        <nav><ol class="breadcrumb"><li>Page 1</li><li>Page 2</li><li id="p3">Page 3</li><li id="p4">Page 4</li>
        <li>Page 5</li><li>Page 6</li><li>Page 7</li></ol></nav>
        <form><div id="questions"></div><button type="button" id="back">Back</button>
          <button type="button" id="continue">Continue</button></form></main>
        <script>
          const radio = (name, question) => '<div class="form-group"><label class="control-label">' + question +
            ' *</label><div><div><label><input required type="radio" name="' + name +
            '" value="yes">Yes</label></div><div><label><input type="radio" name="' + name +
            '" value="no">No</label></div></div></div>';
          function step(number) {
            document.querySelector('#p3').classList.toggle('active', number === 3);
            document.querySelector('#p4').classList.toggle('active', number === 4);
            document.querySelector('#questions').innerHTML =
              (number === 3 ? radio('citizen', 'Are you a US citizen?') : '') +
              radio('clearance', 'Do you currently hold a security clearance?');
          }
          document.querySelector('#back').onclick = () => step(3);
          document.querySelector('#continue').onclick = () => step(4);
          step(3);
        </script>`);
      return;
    }
    if (request.url.startsWith("/greenhouse/disclosure/")) {
      const questions = { gender: "Gender", hispanic_ethnicity: "Are you Hispanic/Latino?",
        race: "Please identify your race", veteran_status: "Veteran Status" };
      const fields = Object.entries(questions).map(([id, label]) =>
        `<label for="${id}">${label}</label><div class="select__control"><input id="${id}" role="combobox" aria-expanded="false"></div>`);
      response.end(greenhouse.replace("</form>", `${fields.join("")}</form>`));
      return;
    }
    response.end(request.url.startsWith("/ashby") ? ashby : request.url === "/greenhouse" ? greenhouse :
      request.url === "/greenhouse/another-job" ? greenhouse.replaceAll("question_124", "question_900").replaceAll("question_125", "question_901")
        .replace('<div id="clearance-error"></div>', '<div id="clearance-error">Make a selection.</div>') :
      request.url.startsWith("/apply") ? form : '<main><h1>Engineering role</h1><a href="/apply/42">Apply now</a></main>');
  });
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
      db.createObjectStore("preferences").put({ obsolete: { value: "Old training" } }, "trainedFields");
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
      transaction.oncomplete = () => { db.close(); resolve([old.result ?? null, current.result]); };
    };
  })), [null, "{}"]);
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
  const greenhouseCount = await verifiedList.count();
  await posting.locator("#preferred_name").fill("Changed");
  await saveVerified.click();
  await popup.getByText("An answer changed.", { exact: false }).waitFor();
  await posting.locator("#preferred_name").fill("Ace");
  await saveVerified.click();
  await popup.getByText(`Saved ${greenhouseCount} verified answers.`, { exact: true }).waitFor();
  await popup.getByRole("button", { name: "Review filled answers" }).click();
  await popup.getByText("All filled answers on this page are already verified.").waitFor();
  assert.equal(await saveVerified.isVisible(), false);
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
    const { setDownloadFolder } = await import("./model.js");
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
    const { getDownloadFolder, listResumeArchive } = await import("./model.js");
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
    const { getDownloadFolder, setActiveDownload } = await import("./model.js");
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
    const { listResumeArchive } = await import("./model.js");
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
  await verifiedList.filter({ hasText: /Are you a US citizen.*Yes/i }).waitFor();
  await verifiedList.filter({ hasText: /currently hold a security clearance.*No/i }).waitFor();
  await save.click();
  await popup.getByText("Saved 2 verified answers.", { exact: true }).waitFor();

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
  await popup.getByText("All filled answers on this page are already verified.").waitFor();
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
    const { getTrainedFields } = await import("./model.js");
    return Object.values(await getTrainedFields()).some(entry => entry.answers.some(answer => answer.value === "Operations"));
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
    const { getTrainedFields } = await import("./model.js");
    return Object.values(await getTrainedFields()).filter(entry => ["team preference", "office preference"].includes(entry.question));
  });
  assert.deepEqual(savedTraining.flatMap(record => record.answers.map(answer => answer.value)).sort(),
    ["Infrastructure", "Operations", "Platform", "Seattle"]);
  assert.ok(savedTraining.every(record => Object.keys(record).sort().join() === "answers,question,type"));

  await posting.goto(`${origin.replace("127.0.0.1", "localhost")}/unknown/matching-forms`);
  await popup.reload();
  await popup.getByRole("button", { name: "Fill application" }).click();
  await popup.locator("#filled-count").getByText("2", { exact: true }).waitFor();
  assert.equal(await posting.getByLabel("Team preference").inputValue(), "Operations");
  assert.equal(await posting.getByLabel("Office preference").inputValue(), "Seattle");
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
  await popup.getByText(/Learned 5 fields\. Saved 4 new answers/).waitFor();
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
    const { getTrainingFile } = await import("./model.js");
    const database = JSON.parse(await (await (await getTrainingFile()).getFile()).text());
    return database.fields['["textarea","tell us about something you built"]'].answers[0].value;
  }), "An example project.");

  await posting.goto(`${origin}/ashby-essay/source`);
  await popup.reload();
  await posting.getByLabel("Tell us about something you built").fill("My revised project answer.");
  await collectAndSave();
  await popup.getByText(/Saved 1 new answer for matching fields/).waitFor();
  await posting.reload();
  await fillApplication.click();
  await popup.locator("#filled-count").getByText("4", { exact: true }).waitFor();
  assert.equal(await posting.getByLabel("Tell us about something you built").inputValue(), "My revised project answer.");
  assert.deepEqual(await settings.evaluate(async () => {
    const { getTrainingFile } = await import("./model.js");
    const database = JSON.parse(await (await (await getTrainingFile()).getFile()).text());
    return { version: database.version,
      answers: database.fields['["textarea","tell us about something you built"]'].answers.map(answer => answer.value) };
  }), { version: 1, answers: ["An example project.", "My revised project answer."] });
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
    const { getTrainingFile } = await import("./model.js");
    const database = JSON.parse(await (await (await getTrainingFile()).getFile()).text());
    return database.fields['["textarea","tell us about something you built"]'].answers.map(record => record.value);
  }), ["An example project.", "Edited in Bidbot Settings."]);
  await posting.goto(`${origin}/ashby-essay/source`);
  await popup.reload();
  await fillApplication.click();
  await popup.locator("#filled-count").getByText("4", { exact: true }).waitFor();
  assert.equal(await posting.getByLabel("Tell us about something you built").inputValue(), "Edited in Bidbot Settings.");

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
    const { getTrainingFile } = await import("./model.js");
    const database = JSON.parse(await (await (await getTrainingFile()).getFile()).text());
    return database.fields['["custom","gender"]'].answers.map(record => record.value);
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
    const { getTrainedFields } = await import("./model.js");
    const trained = await getTrainedFields();
    return ["gender", "are you hispanic/latino", "please identify your race", "veteran status"]
      .filter(question => trained[JSON.stringify(["custom", question])]?.answers.length).sort();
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
