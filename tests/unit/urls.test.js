import assert from "node:assert/strict";
import { test } from "node:test";
import { applicationTabUrl, findJob, jobKey } from "../../extension/shared/urls.js";

test("Chrome withholding a tab URL gets an access message, and ADP session tokens stay out of saved keys", () => {
  assert.throws(() => applicationTabUrl({ id: 17 }), { code: "tab-access", message: /toolbar icon/ });
  const page = "https://myjobs.adp.com/example/cx/app?reqId=123";
  const live = `${page}&myJobsToken=session-token`;
  assert.equal(applicationTabUrl({ url: live }), live);
  assert.equal(jobKey(live), page);
  assert.notEqual(jobKey(`https://example.test/jobs?myJobsToken=part-of-identity`), "https://example.test/jobs");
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
