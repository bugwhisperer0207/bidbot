import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright-core";
import { addTrainingValue, parseTraining, serializeTraining } from "../../extension/storage/training-format.js";

async function application(t, html) {
  const browser = await chromium.launch({ channel: "chromium" });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.route("http://localhost/**", route => route.fulfill({
    contentType: "text/html", body: `<!doctype html><form id="application-form">${html}</form>`
  }));
  await page.goto("http://localhost/application");
  const inject = async () => {
    for (const name of ["answers", "form"]) {
      await page.addScriptTag({ path: `extension/autofill/${name}.js` });
    }
  };
  await inject();
  const collect = () => page.evaluate(async () => (await bidbotForm.captureAnswers({
    url: location.href, training: true, trained: {}
  })).fields);
  const fill = trained => page.evaluate(trained => bidbotForm.fill({
    url: location.href, strict: true, trained, profile: {}, overrides: {}
  }), trained);
  const reload = async () => { await page.reload(); await inject(); };
  return { page, collect, fill, reload };
}

test("collect and replay editable controls without storing actions, passwords, hidden fields or consent", async t => {
  const values = {
    date: "2027-01-02", time: "09:30", "datetime-local": "2027-01-02T09:30", week: "2027-W01",
    month: "2027-01", range: "35", color: "#906abc", search: "Engineering", number: "0"
  };
  const { page, fill, collect, reload } = await application(t, `
    ${Object.keys(values).map(type => `<label>Example ${type}<input name="${type}" type="${type}"></label>`).join("")}
    <label>Primary tool<input list="tools" name="tool"></label>
    <datalist id="tools"><option value="Tool A"><option value="Tool B"></datalist>
    <div role="textbox" contenteditable="true" aria-label="Project notes"></div>
    <label><input type="checkbox" id="remote">Open to remote work</label>
    <label><input type="checkbox" id="consent">I agree to the terms</label>
    <label>Private<input type="hidden" value="ignore"></label>
    <label>Login<input type="password" hidden value="ignore"></label>
    <label>Code<input autocomplete="one-time-code" value="ignore"></label>
    <label>Locked<input readonly value="ignore"></label>
    <button type="submit">Apply</button><button type="reset">Clear</button>
  `);
  await page.evaluate(values => {
    for (const [type, value] of Object.entries(values)) document.querySelector('[name="' + type + '"]').value = value;
  }, values);
  await page.locator("[name=tool]").fill("Tool B");
  await page.locator("[contenteditable]").fill("First line\nSecond line");
  await page.locator("#remote").check();
  await page.locator("#consent").check();
  const fields = await collect();
  const saved = Object.create(null);
  for (const { signature, saveValue, value } of fields) {
    if (saveValue) addTrainingValue(saved, signature.question, signature.type, value);
  }
  assert.equal(fields.length, Object.keys(values).length + 4);
  assert.equal(fields.find(item => item.field.id === "consent").blocked, true);
  assert.equal(Object.keys(saved).length, Object.keys(values).length + 3);
  await reload();
  const result = await fill(parseTraining(serializeTraining(saved)));
  assert.equal(result.filled, Object.keys(saved).length, JSON.stringify(result.review));
  assert.deepEqual(await page.evaluate(() => Object.fromEntries(new FormData(document.querySelector("form")))),
    { ...values, tool: "Tool B" });
  assert.equal(await page.locator("[contenteditable]").innerText(), "First line\nSecond line");
  assert.equal(await page.locator("#remote").isChecked(), true);
  assert.equal(await page.locator("#consent").isChecked(), false);
});

test("native selects wait for delayed options, match codes, and preserve a preselected answer", async t => {
  const { page, fill } = await application(t, `
    <label>Area<select id="area"><option value="E">East</option></select></label>
    <label>Existing<select id="existing"><option>East</option><option selected>West</option></select></label>
    <label>Unavailable<select id="unavailable" required><option value="">Select</option>
      <optgroup disabled><option value="c">Central</option></optgroup><option>Other</option></select></label>
  `);
  await page.evaluate(() => {
    const select = document.querySelector("#area");
    setTimeout(() => select.add(new Option("West", "W")), 220);
    select.addEventListener("change", () => {
      select.innerHTML = '<option>Other</option><option value="W" selected>West</option>';
    });
  });
  const result = await fill({ area: { select: ["W"] }, existing: { "select-one": ["East"] },
    unavailable: { "select-one": ["Central"] } });
  assert.equal(await page.locator("#area").inputValue(), "W");
  assert.equal(await page.locator("#existing").inputValue(), "West");
  assert.equal(await page.locator("#unavailable").inputValue(), "");
  assert.equal(result.filled, 1);
  assert.equal(result.kept, 1);
  assert.deepEqual(result.review.map(item => item.label), ["Unavailable"]);
});

test("standalone ARIA radios, listboxes, switches and grouped buttons replay through click handlers", async t => {
  const { page, collect, fill, reload } = await application(t, `
    <div role="radiogroup" aria-label="Office">
      <button type="button" role="radio" aria-checked="false">Atlanta</button>
      <button type="button" role="radio" aria-checked="false">London</button>
    </div>
    <div role="listbox" aria-label="Focus">
      <div role="option" aria-selected="false">Data</div><div role="option" aria-selected="false">Web</div>
    </div>
    <button type="button" role="switch" aria-checked="false">Weekend availability</button>
    <fieldset><legend>Travel availability</legend>
      <button type="button" aria-pressed="false">Yes</button>
      <button type="button" aria-pressed="false">No</button>
    </fieldset>
    <script>
      document.addEventListener("click", ({ target }) => {
        if (target.hasAttribute("aria-checked")) target.setAttribute("aria-checked", "true");
        if (target.hasAttribute("aria-selected")) target.setAttribute("aria-selected", "true");
        if (target.hasAttribute("aria-pressed")) target.setAttribute("aria-pressed", "true");
      });
    </script>
  `);
  await page.getByText("London").click();
  await page.getByText("Data").click();
  await page.getByText("Weekend availability").click();
  await page.getByText("Yes").click();
  const saved = Object.create(null);
  for (const { signature, saveValue, value } of await collect()) {
    assert.ok(saveValue);
    addTrainingValue(saved, signature.question, signature.type, value);
  }
  await reload();
  assert.equal((await fill(saved)).filled, 4);
  assert.deepEqual((await collect()).map(item => item.value), ["London", "Data", "Checked", "Yes"]);
});
