export function webUrl(value) {
  let url;
  try {
    url = new URL(String(value ?? "").trim());
  } catch {
    throw new Error("Enter a valid HTTP or HTTPS page URL.");
  }
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) {
    throw new Error("Enter a valid HTTP or HTTPS page URL.");
  }
  return url;
}

export function applicationTabUrl(tab) {
  if (!tab?.url) {
    const error = new Error("Bidbot needs access to this tab. Click Bidbot’s toolbar icon on the application page, then try again.");
    error.code = "tab-access";
    throw error;
  }
  return webUrl(tab.url).href;
}

export function jobKey(value) {
  const url = webUrl(value);
  for (const name of [...url.searchParams.keys()]) {
    if (/^(utm_.+|gclid|fbclid)$/i.test(name) ||
        (url.hostname === "myjobs.adp.com" && name.toLowerCase() === "myjobstoken")) url.searchParams.delete(name);
  }
  url.searchParams.sort();
  url.pathname = url.pathname.replace(/\/+$/, "") || "/";
  return url.href;
}

export function hostPattern(value) {
  const url = webUrl(value);
  return `${url.protocol}//${url.hostname}/*`;
}

export function findJob(jobs, url) {
  const key = jobKey(url);
  const matches = jobs.filter(job =>
    jobKey(job.posting) === key || (job.application && jobKey(job.application) === key)
  );
  if (matches.length > 1) throw new Error("Multiple saved jobs match this page. Check your job URLs in Settings.");
  return matches[0];
}
