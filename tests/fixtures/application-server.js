import { readFileSync } from "node:fs";
import { createServer } from "node:http";

const readPage = name => readFileSync(new URL(`pages/${name}.html`, import.meta.url), "utf8");
const form = readPage("standard");
const greenhouse = readPage("greenhouse");
const ashby = readPage("ashby");

export function createApplicationServer() {
  return createServer((request, response) => {
    response.setHeader("content-type", "text/html; charset=utf-8");
    if (request.url === "/native-controls") {
      response.end(readPage("native-controls"));
      return;
    }
    if (request.url === "/picker") {
      response.end(`<!doctype html><main>
        <label>Primary discipline<input name="q1"></label>
        <label>Secondary discipline<input name="q2"></label>
      </main>`);
      return;
    }
    if (request.url.startsWith("/typed/")) {
      const variant = request.url.slice("/typed/".length);
      const question = "What is your gender?";
      const form = {
        text: `<label>${question} *<input name="question_123" required></label>`,
        select: `<label>${question}<select name="question_456" required>
          <option value="">Select...</option><option value="1">Woman</option><option value="2">Man</option>
          </select></label>`,
        man: `<fieldset><legend>${question}</legend>
          <label><input type="radio" name="q9" value="x">Woman</label>
          <label><input type="radio" name="q9" value="y">Man</label></fieldset>`,
        male: `<fieldset><legend>${question}</legend>
          <label><input type="radio" name="q10" value="24">Female</label>
          <label><input type="radio" name="q10" value="25">Male</label></fieldset>`
      };
      response.end(variant === "select" ?
        `<!doctype html><form>${form[variant]}<label>New question<input name="question_123" required></label></form>` :
        `<!doctype html><form id="application-form">${form[variant]}</form>`);
      return;
    }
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
        <form><h2>Assignment</h2><label>${matching ? "Preferred office" : "Office preference"}<input name="${matching ? "office_preference" : "office"}" required></label></form>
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
}
