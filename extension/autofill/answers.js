(() => {
  const normalize = value => String(value ?? "").normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
  const optionText = value => normalize(value).replace(/^(?:please )?(?:select|choose)(?: an? (?:option|answer))?[. …]*$/, "");

  function selectOption(options, answer, codes = []) {
    if (!normalize(answer)) return null;
    const matches = options.filter(option => optionText(option) === normalize(answer));
    if (matches.length) return matches.length === 1 ? matches[0] : null;
    const byValue = options.filter((_, index) => normalize(codes[index]) === normalize(answer));
    if (byValue.length !== 1) return null;
    return options.filter(option => normalize(option) === normalize(byValue[0])).length === 1 ? byValue[0] : null;
  }

  function salaryOption(options, amount) {
    const money = "(?:usd\\s*|us\\$\\s*|\\$\\s*)?(\\d[\\d,]*(?:\\.\\d+)?)\\s*(k)?";
    const range = new RegExp(`^${money}\\s*(?:-|–|—|to)\\s*${money}$`, "i");
    const exact = new RegExp(`^${money}$`, "i");
    const asNumber = (number, unit) => Number(number.replaceAll(",", "")) * (unit ? 1000 : 1);
    const matches = options.filter(option => {
      const label = normalize(option);
      const bounds = label.match(range);
      if (bounds) {
        const low = asNumber(bounds[1], bounds[2] || (asNumber(bounds[1]) < 1000 && bounds[4]));
        const high = asNumber(bounds[3], bounds[4]);
        return low <= amount && amount <= high;
      }
      const value = label.match(exact);
      return value && asNumber(value[1], value[2]) === amount;
    });
    return matches.length === 1 ? matches[0] : null;
  }

  const fields = [
    ["firstName", /^(?:legal |given )?first name$|^given name$/],
    ["lastName", /^(?:legal )?last name$|^(?:family name|surname)$/],
    ["preferredName", /^preferred (?:first )?name$/],
    ["fullName", /^(?:(?:legal )?full )?name$/],
    ["email", /^(?:your )?e-?mail(?: address)?$/],
    ["phone", /^(?:(?:your|mobile|cell|primary) )?(?:phone|telephone)(?: number)?(?: \(optional\))?$|^mobile number$/],
    ["street", /^(?:address|street address|street|address(?: line)?[ -]?1|mailing address line 1)$/],
    ["city", /^(?:current )?city(?: of residence)?$|^location \(city\)$/],
    ["region", /^(?:state|province|region|state \/ province|state\/province)$/],
    ["country", /^(?:current )?country(?: of residence)?$/],
    ["postalCode", /^(?:zip(?: code)?|postal code|zip \/ postal code)$/],
    ["linkedin", /^(?:your )?linkedin(?: profile)?(?: url| link)?$/],
    ["website", /^(?:personal )?(?:website|portfolio)(?: url| link)?$/]
  ];
  const aliases = {
    "given-name": "firstName", "first-name": "firstName", firstname: "firstName", forename: "firstName", fname: "firstName",
    "family-name": "lastName", "last-name": "lastName", lastname: "lastName", surname: "lastName", lname: "lastName",
    "preferred-name": "preferredName", "preferred-first-name": "preferredName",
    name: "fullName", "full-name": "fullName", fullname: "fullName",
    email: "email", "email-address": "email", emailaddress: "email",
    tel: "phone", "tel-national": "phone", phone: "phone", "phone-number": "phone", phonenumber: "phone", mobile: "phone",
    "street-address": "street", "address-line1": "street", "address-line-1": "street", "street": "street",
    "address-level2": "city", city: "city", "candidate-location": "city",
    "address-level1": "region", state: "region", province: "region", region: "region",
    country: "country", "country-name": "country",
    "postal-code": "postalCode", zipcode: "postalCode", "zip-code": "postalCode", zip: "postalCode",
    linkedin: "linkedin", "linkedin-url": "linkedin", "linkedin-profile": "linkedin",
    website: "website", "personal-website": "website", portfolio: "website", "portfolio-url": "website"
  };
  const identity = value => normalize(String(value || "").replace(/([a-z0-9])([A-Z])/g, "$1-$2"))
    .replace(/[\s_.\[\]-]+/g, "-").replace(/^-|-$/g, "")
    .replace(/^(?:application|applicant|candidate|profile|contact|personal)-(?!(?:location)$)/, "");
  const questionLabel = value => normalize(value).replace(/^[*\s]+|[?*:：\s]+$/g, "")
    .replace(/\s*\((?:required|optional)\)$/, "");
  const normalizeQuestion = value => questionLabel(value).replace(/[?*:：\s]+$/g, "").replace(/[‘’]/g, "'");
  const canonicalType = type => type === "select" ? "select-one" : type;
  const multipleType = type => type === "multi" || type === "select-multiple";
  function trainingType(field) {
    if (field.kind === "select") return "select-one";
    if (field.kind === "multi" && field.type === "select-multiple") return field.type;
    return field.kind === "text" ? field.type || "text" : field.kind;
  }

  function trainingKey(field) {
    const type = trainingType(field);
    const label = normalizeQuestion(field.label);
    const question = label && !/^(?:type here|enter (?:text|your answer)|select|choose)[. …]*$/.test(label)
      ? label : normalizeQuestion(field.name || field.id);
    return type && question ? { question, type } : null;
  }

  function findTrainedField(questions, field) {
    const key = trainingKey(field);
    if (!key) return;
    const { question, type } = key;
    if (Object.hasOwn(questions, question)) return { question, type, types: questions[question] };

    // Keep older name-based matches for short captions, never over a different explicit question.
    if (/\?|^(?:are|can|could|do|have|how|what|would)\b/i.test(field.label || "")) return;
    const names = [normalizeQuestion(field.name), identity(field.name).replace(/-/g, " ")];
    const name = names.find(name => name && Object.hasOwn(questions, name) &&
      Object.keys(questions[name]).some(saved => canonicalType(saved) === type) && (!field.label ||
        name.split(/\W+/).some(word => word.length > 2 && question.split(/\W+/).includes(word))));
    if (name) return { question: name, type, types: questions[name] };
  }

  // These are equivalent labels only for the gender question. Never supply a default.
  function optionMeaning(question, value) {
    const text = normalize(value);
    if (/^(?:what is |what's )?(?:your )?gender(?: identity)?$/.test(question)) {
      if (text === "man") return "male";
      if (text === "woman") return "female";
    }
    return text;
  }

  function matchingValues({ question, type }, values, options, codes) {
    const matches = new Map();
    for (const value of values) {
      if (Array.isArray(value)) {
        if (!multipleType(type) || !value.length) continue;
        const selected = options.length ? value.map(choice => selectOption(options, choice, codes)) : value;
        if (selected.every(Boolean)) matches.set(answerValue(selected), selected);
        continue;
      }
      if (multipleType(type) || !normalize(value)) continue;
      if (type === "number" && !/^-?(?:\d+|\d*\.\d+)(?:e[+-]?\d+)?$/i.test(value)) continue;
      if (type === "month" && !/^\d{4,}-(?:0[1-9]|1[0-2])$/.test(value)) continue;
      const meaning = optionMeaning(question, value);
      let selected = value;
      if (options.length) {
        selected = selectOption(options, value, codes);
        if (!selected) {
          const equivalents = options.filter(option => optionMeaning(question, option) === meaning);
          if (equivalents.length !== 1) continue;
          selected = equivalents[0];
        }
      }
      const key = options.length ? optionMeaning(question, selected) : meaning;
      if (!matches.has(key)) matches.set(key, selected);
    }
    if (matches.size > 1) return { ambiguous: true };
    return matches.size ? { value: matches.values().next().value } : {};
  }

  const singleValueTypes = new Set(["text", "input", "textarea", "email", "tel", "url", "number", "month",
    "date", "time", "datetime-local", "week", "search", "contenteditable", "radio", "toggle", "select-one", "custom"]);

  function trainedAnswer(entry, options = [], preferred, codes = []) {
    if (!entry) return preferred === undefined ? {} : { value: preferred };
    if (preferred !== undefined) {
      const scoped = matchingValues(entry, [preferred], options, codes);
      if (scoped.value !== undefined) return scoped;
    }
    const type = canonicalType(entry.type);
    const direct = [];
    const alternatives = [];
    for (const [savedType, values] of Object.entries(entry.types)) {
      const other = canonicalType(savedType);
      if (type === other) direct.push(...values);
      else if ((singleValueTypes.has(type) && singleValueTypes.has(other)) ||
          (multipleType(type) && multipleType(other))) alternatives.push(...values);
    }
    const match = matchingValues(entry, direct, options, codes);
    return match.value !== undefined || match.ambiguous ? match : matchingValues(entry, alternatives, options, codes);
  }

  const answerValue = value => JSON.stringify(Array.isArray(value) ? [...value].sort() : value);
  const resumeIdentity = question => question.kind === "file" &&
    ([question.name, question.id].some(value => /^(?:resume|resume-file|cv|cv-file)$/.test(identity(value))) ||
      /^(?:(?:upload|attach)(?: your)?\s+)?(?:r[eé]sum[eé]|cv)(?:\s*[/／]\s*(?:r[eé]sum[eé]|cv))?(?:\s+(?:file|upload))?(?:\s*\((?:pdf|docx?|pdf or docx?)\))?$/i.test(questionLabel(question.label)));

  function standardField(question) {
    if (["file", "checkbox", "radio", "toggle", "multi"].includes(question.kind)) return;
    const label = questionLabel(question.label).replace(/^your /, "");
    const labeled = fields.find(([, matcher]) => matcher.test(label))?.[0];
    if (labeled) return labeled;
    if (/\?|^(?:are|can|could|do|have|how|what|would)\b|\b(?:reference|emergency|referrer|supervisor|manager|citizenship|clearance|authorize|sponsor)\b/i.test(question.label || "")) return;
    const type = ["email", "tel"].includes(question.type) ? question.type : "";
    const matches = [question.autocomplete?.trim().split(/\s+/).at(-1), question.name, question.id, type]
      .map(identity).filter(key => Object.hasOwn(aliases, key)).map(key => aliases[key]);
    const unique = new Set(matches);
    if (unique.size === 1) return matches[0];
  }

  function cityOption(options, profile) {
    if (!profile.city) return null;
    const tokens = value => normalize(value).replace(/[^\p{L}\p{N}]+/gu, " ").trim();
    const city = tokens(profile.city);
    const regions = [profile.region, profile.regionCode].filter(Boolean).map(tokens);
    const matches = options.filter(option => {
      const [name, region] = option.split(",");
      return tokens(name) === city && region && regions.includes(tokens(region));
    });
    return matches.length === 1 ? matches[0] : matches.length ? null : selectOption(options, profile.city);
  }

  function resolve(question, profile, overrides) {
    const label = questionLabel(question.label);
    const context = normalize([question.label, question.help, ...question.options].join(" "));
    const choices = question.options.length > 0;
    const exact = overrides[question.key];

    function answer(value, draft = false) {
      if (question.kind === "multi") {
        const selections = Array.isArray(value) ? value : [];
        const matches = selections.map(selection => selectOption(question.options, selection));
        return matches.length && matches.every(Boolean) && new Set(matches).size === matches.length
          ? { value: matches, draft } : { reason: "No saved selection matches all of the available choices." };
      }
      if (value === undefined || value === null || !normalize(value)) return { reason: "No saved answer." };
      if (!choices) return { value: String(value), draft };
      const option = selectOption(question.options, value, question.codes);
      return option ? { value: option, draft } : { reason: "No unique option matches the saved answer." };
    }

    if (question.kind === "file") {
      return resumeIdentity(question)
        ? { resume: true }
        : { reason: "Choose the requested file manually." };
    }
    if (/\b(?:certify|attest|agree|consent|acknowledge)\b/.test(label)) {
      return { reason: "Review and answer this question directly." };
    }
    if (Object.hasOwn(overrides, question.key)) return answer(exact);
    if (question.kind === "checkbox") return { reason: "Review and answer this question directly." };

    const name = standardField(question);
    if (name) {
      const value = profile[name];
      if (name === "street" && /city.*(?:region|state).*country/.test(normalize(question.help))) {
        return answer([value, profile.city, profile.regionCode || profile.region, profile.postalCode, profile.country]
          .filter(Boolean).join(", "));
      }
      if (choices && name === "region" && profile.regionCode && !selectOption(question.options, value)) {
        return answer(profile.regionCode);
      }
      if (choices && name === "city") return answer(cityOption(question.options, profile));
      if (choices && name === "country" && normalize(value) === "united states" && !selectOption(question.options, value)) {
        const compatible = question.options.filter(option => /^(?:united states of america|usa|us|u\.s\.)$/i.test(option));
        return answer(compatible.length === 1 ? compatible[0] : undefined);
      }
      return answer(value);
    }

    const section = normalize(question.section);
    const current = (profile.workHistory || []).filter(item => !item.end);
    if (/^(?:professional |profile )?headline$/.test(label)) {
      return answer(profile.headline || (current.length === 1 ? current[0].title : undefined));
    }
    if (/^(?:(?:professional|profile) )?summary$/.test(label)) {
      const entry = current.length === 1 ? current[0] : null;
      return answer(profile.summary || (entry && `I am a ${entry.title} at ${entry.employer}.`), true);
    }
    const named = (profile.workHistory || []).filter(item => section === normalize(item.employer));
    const selectedWork = named.length === 1 ? named[0] :
      current.length === 1 && (/^(?:current|most recent) (?:employment|employer|job|position|role)$/.test(section) ||
        /^(?:current|most recent) /.test(label)) ? current[0] : null;
    const workLabel = label.replace(/^(?:current|most recent) /, "");
    if (selectedWork && /^(?:employer(?: name)?|company(?: name)?|job title|position title|title|location|start date|end date|start year|end year)$/.test(workLabel)) {
      if (/^employer|^company/.test(workLabel)) return answer(selectedWork.employer);
      if (/title$/.test(workLabel)) return answer(selectedWork.title);
      if (workLabel === "location") return answer(selectedWork.location);
      const date = selectedWork[workLabel.startsWith("start") ? "start" : "end"];
      return answer(workLabel.endsWith("year") ? date?.slice(0, 4) : date);
    }

    const education = profile.education || [];
    const educationLabels = /^(?:school(?: name)?|university(?: name)?|college(?: name)?|institution(?: name)?|degree(?: level)?|major|field of study|graduation year|graduation date|start date|end date)$/;
    if (education.length === 1 && educationLabels.test(label)) {
      const [school] = education;
      if (/^(?:school|university|college|institution)/.test(label)) return answer(school.institution);
      if (label.startsWith("degree")) return answer(school.degree);
      if (label === "major" || label === "field of study") return answer(school.field);
      if (label === "graduation year") return answer(school.end?.slice(0, 4));
      if (label === "graduation date" || /^(?:education|academic history)$/.test(section)) {
        return answer(label === "start date" ? school.start : school.end);
      }
    }

    if (/\b(?:salary|compensation)\b/.test(label)) {
      const match = /\b(?:desired|expected|expectations?|target)\b|^salary(?:\s*\(|$)/.test(label);
      if (!match || /\b(?:minimum|maximum|current|previous|total|equity|bonus|variable|ote)\b/.test(label) ||
          (/\bcompensation\b/.test(label) && !/\bbase\b/.test(context))) {
        return { reason: "This question needs a separate compensation answer." };
      }
      if (/\b(?:hourly|weekly|monthly|biweekly|daily|per hour|per week|per month|per day|cad|aud|nzd|eur|gbp|inr|jpy|canadian|australian|euros?|pounds?)\b|[€£₹¥]|(?:ca|au|nz)\$/i.test(context)) {
        return { reason: "The requested pay period or currency needs review." };
      }
      const salary = Number(profile.salary);
      if (!Number.isFinite(salary) || salary <= 0) return { reason: "No annual base salary is saved." };
      const explicitUsd = /\b(?:usd|u\.s\. dollars|us dollars)\b|us\$/.test(context);
      const explicitAnnual = /\b(?:annual(?:ly)?|yearly|per year|per annum)\b|\/year\b/.test(context);
      const knownUnits = profile.assumeSalaryUnits || (explicitUsd && explicitAnnual);
      if (question.kind === "textarea" || (question.kind === "text" && !question.numeric && !knownUnits)) {
        return answer(`USD ${salary.toLocaleString("en-US")} annual base salary`);
      }
      if (!knownUnits) {
        return { reason: "Confirm that the field expects USD per year." };
      }
      if (choices) {
        const option = salaryOption(question.options, salary);
        return option ? { value: option } : { reason: "No unique salary option fits your target." };
      }
      return answer(salary);
    }

    if (!choices && ["text", "textarea"].includes(question.kind)) {
      const skill = label.match(/^(?:please )?(?:(?:describe|summarize|tell us about) your (?:work )?experience (?:with|in|using) (.+)|(?:describe|summarize|tell us about) your (.+) experience)$/);
      if (skill) {
        const canonical = value => normalize(value).replace(/\bf5 big[- ]ip (ltm|gtm)\b/g, "f5 $1")
          .replace(/^tower$/, "ansible tower").replace(/^ansible automation platform$/, "aap");
        const topics = (skill[1] || skill[2]).split(/\s*,\s*|\s+or\s+|\s+and\s+/).map(canonical);
        const evidence = profile.evidence || [];
        const matches = evidence.filter(entry => topics.includes(canonical(entry.skill)));
        const complete = !/\s+and\s+/.test(skill[1] || skill[2]) || topics.every(topic =>
          matches.some(entry => canonical(entry.skill) === topic));
        if (complete && matches.length) {
          const facts = new Set(matches.flatMap(entry => entry.text.split(/\r?\n/).map(line => line.trim())).filter(Boolean));
          return answer([...facts].map(line => /[.!?]$/.test(line) ? line : `${line}.`).join(" "), true);
        }
      }
    }
    return { reason: "No matching answer for this question." };
  }

  globalThis.bidbotAnswers = { normalize, resolve, salaryOption, standardField, resumeIdentity,
    normalizeQuestion, canonicalType, trainingKey, findTrainedField, trainedAnswer, answerValue };
})();
