(() => {
  const { normalize, resolve, standardField, resumeIdentity, trainingKey, trainingContext, trainedAnswer } = globalThis.bidbotAnswers;
  const selector = "input, textarea, select, [role=combobox], button[aria-haspopup=listbox]";
  const customSelector = "[role=combobox], button[aria-haspopup=listbox]";
  const ignored = new Set(["button", "submit", "reset", "image", "hidden", "password", "search"]);
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const clean = text => (text || "").replace(/\s+/g, " ").trim();
  const isPlaceholder = text => /^(?:(?:please )?(?:select|choose)(?:\s+(?:an?\s+)?[^.?!]+)?|[-–—\s]+)[. …]*$/i.test(clean(text));
  const parent = element => element.parentElement || element.getRootNode()?.host;
  function deepQuery(root, query) {
    if (!root) return [];
    const results = [...root.querySelectorAll(query)];
    for (const element of [root, ...root.querySelectorAll("*")]) {
      if (element.shadowRoot) results.push(...deepQuery(element.shadowRoot, query));
    }
    return results;
  }
  function contains(root, element) {
    for (let node = element; node; node = parent(node)) {
      if (node === root) return true;
    }
    return false;
  }
  function findId(element, id) {
    for (let node = element; node; node = node.getRootNode()?.host) {
      const match = node.getRootNode()?.getElementById?.(id);
      if (match) return match;
    }
    return null;
  }
  function visible(element) {
    if (!element?.getClientRects().length || getComputedStyle(element).visibility !== "visible") return false;
    for (let node = element; node; node = parent(node)) {
      if (node.matches("[inert],[aria-hidden=true]")) return false;
    }
    return true;
  }
  const refs = (element, attribute) => (element.getAttribute(attribute) || "").split(/\s+/)
    .map(id => id && findId(element, id)?.textContent).filter(Boolean).join(" ");
  const labelText = label => {
    const copy = label.cloneNode(true);
    copy.querySelectorAll(`${selector}, button, [hidden], [aria-hidden=true]`).forEach(child => child.remove());
    return copy.textContent;
  };
  function labelFor(element) {
    const direct = refs(element, "aria-labelledby") || element.getAttribute("aria-label") ||
      [...(element.labels || [])].map(labelText).join(" ");
    if (direct) return clean(direct);
    for (let host = element.getRootNode()?.host; host && host !== document.body; host = host.getRootNode()?.host) {
      const label = host.getAttribute("aria-label") || refs(host, "aria-labelledby") ||
        host.querySelector(":scope > label, :scope > [slot=label]")?.textContent;
      if (label) return clean(label);
    }
    for (let node = element, i = 0; node && i < 4; node = parent(node), i++) {
      const controls = node === element ? [element] : deepQuery(node, selector);
      if (controls.some(control => control !== element)) break;
      const previous = node.previousElementSibling;
      if (previous?.matches("label") && (!previous.control || previous.control === element)) {
        const caption = clean(labelText(previous));
        if (caption) return caption;
      }
    }
    return clean(element.getAttribute("placeholder"));
  }
  const workableResume = element => element.matches('input[type=file][data-ui=resume]') &&
    element.closest('form[data-ui="application-form"]');
  const semantics = element => ({
    name: element.getAttribute("name"), id: element.id, autocomplete: element.getAttribute("autocomplete"), type: element.type
  });
  function isResume(element) {
    if (element.type !== "file") return false;
    if (workableResume(element) || resumeIdentity({ ...semantics(element), label: labelFor(element), kind: "file" })) return true;
    if (!/(?:pdf|doc|rtf)/i.test(element.accept)) return false;
    for (let node = parent(element); node && node !== document.body; node = parent(node)) {
      if (/(?:^|-)resume-(?:upload|attachment|field)$/.test(node.localName)) return true;
    }
    return false;
  }
  const resumeLabel = element => isResume(element) ? "Resume" : labelFor(element);
  const radioSurface = element => element.closest('[role="radio"]');
  const ashbyChoiceSelector = ".ashby-application-form-input-radio-group, .ashby-application-form-input-checkbox-group, .ashby-application-form-input-yesno";
  const ashbyGroup = element => element.closest(ashbyChoiceSelector);
  const ashbyTitle = container => container?.querySelector(":scope > .ashby-application-form-question-title");
  const hasRadioSurface = element => element.type === "radio" &&
    visible(radioSurface(element)) && !radioSurface(element).matches('[aria-disabled="true"]') &&
    radioSurface(element).closest('[role="radiogroup"], fieldset');
  const relevant = element => (!ignored.has(element.type) ||
    (element.type === "button" && element.matches(customSelector))) &&
    !element.matches(":disabled,[aria-disabled=true],[readonly]") &&
    !/captcha/i.test(`${element.id} ${element.getAttribute("name") || ""}`) &&
    (visible(element) || hasRadioSurface(element) ||
      (["radio", "checkbox"].includes(element.type) && [...element.labels].some(visible)) ||
      (["radio", "checkbox"].includes(element.type) && visible(ashbyGroup(element))) ||
      (element.type === "file" && ([...element.labels].some(visible) ||
      (isResume(element) && visible(element.parentElement)))));

  function fieldsIn(root) {
    const descendants = deepQuery(root, selector);
    const elements = root instanceof HTMLFormElement
      ? [...new Set([...descendants, ...[...root.elements].filter(element => element.matches(selector))])]
        .filter(element => !element.form || element.form === root)
      : descendants;
    return elements.filter(element =>
      relevant(element) && (!element.closest("[role=combobox]") ||
        element === element.closest("[role=combobox]"))
    );
  }

  function wizardStep() {
    const stepText = node => clean(node?.getAttribute("aria-label") || node?.textContent).replace(/^[\/›»\s]+/, "");
    const marker = deepQuery(document, '[aria-current="step"],[aria-current="page"],nav .active,ol .active,ul .active,.breadcrumb .active,.pagination .active,.breadcrumb strong,.pagination strong,[role="tab"][aria-selected="true"]')
      .filter(visible).find(node => /^(?:page|step)\s+\d+/i.test(stepText(node)));
    const text = stepText(marker);
    const parsed = text.match(/^(page|step)\s+(\d+)(?:\s+(?:of|\/)\s+(\d+))?/i);
    if (parsed) {
      const number = Number(parsed[2]);
      const navigation = marker.closest("nav,ol,ul,.breadcrumb,.pagination");
      const total = Number(parsed[3]) || Math.max(0, ...[...(navigation?.querySelectorAll("a,button,li") || [])]
        .map(node => stepText(node).match(/^(?:page|step)\s+(\d+)$/i)).filter(Boolean).map(match => Number(match[1])));
      return { number, total, label: `${parsed[1][0].toUpperCase()}${parsed[1].slice(1).toLowerCase()} ${number}` };
    }
    const url = new URL(location.href);
    if (!/\b(?:apply|application|careers|jobs)\b/i.test(url.pathname)) return null;
    const fromUrl = url.pathname.match(/\/(?:page|step)\/(\d+)\/?$/i)?.[1] ||
      url.searchParams.get("step") || url.searchParams.get("page");
    if (/^[1-9]\d*$/.test(fromUrl || "")) return { number: Number(fromUrl), total: 0, label: `Step ${fromUrl}` };
    return null;
  }

  function describeFields(root, fields = fieldsIn(root)) {
    const seen = new Set();
    return fields.flatMap(element => {
      if (seen.has(element)) return [];
      const field = describe(root, element, fields);
      field.nodes.forEach(node => seen.add(node));
      return [field];
    });
  }

  function layoutKey(field) {
    if (field.kind === "file") return isResume(field.element) ? JSON.stringify(["input", "file", "resume"]) : "";
    if (["checkbox", "unsupported"].includes(field.kind)) return "";
    const label = normalize(field.label).replace(/[*?: ]+$/g, "");
    const base = standardField(field) || label || normalize(field.name || field.id);
    return base && JSON.stringify([field.element.localName, field.type || "", base]);
  }

  function layoutOf(root, inventory = false, single = false, fields = describeFields(root)) {
    const step = wizardStep();
    const anchors = [...new Set(fields.map(layoutKey).filter(Boolean))];
    if (anchors.length < (step || single ? 1 : 2)) return null;
    const layout = { anchors: anchors.slice(0, 30), tag: root.localName, id: root.id || "",
      caption: formCaption(root), step: step?.number };
    if (inventory) layout.fields = fields.map(field => ({
      ...fieldMetadata(field), required: field.required, profileField: standardField(field)
    }));
    return layout;
  }

  function matchLayouts(layouts) {
    if (!layouts?.length) return [];
    const fields = describeFields(document.body).map(field => ({ element: field.element, key: layoutKey(field) })).filter(item => item.key);
    const matches = new Set();
    const step = wizardStep();
    for (const { anchors, tag, id, caption, step: savedStep } of layouts) {
      if (!anchors?.length || (savedStep && savedStep !== step?.number)) continue;
      const keys = new Set(anchors);
      const counts = new Map();
      for (const { element, key } of fields) {
        if (!keys.has(key)) continue;
        for (let node = parent(element); node; node = parent(node)) {
          if (!counts.has(node)) counts.set(node, new Set());
          counts.get(node).add(key);
        }
      }
      const candidates = [...counts].filter(([root, shared]) => (!tag || root.localName === tag) &&
        (keys.size > 1 || savedStep || root.matches("form,[role=form]") || (id && root.id === id)) &&
        shared.size >= Math.ceil(keys.size * .75));
      const ranked = [];
      for (const [root, shared] of candidates) {
        if (candidates.some(([child, childKeys]) => child !== root && childKeys.size === shared.size && contains(root, child))) continue;
        const extras = fields.filter(({ element, key }) => !keys.has(key) && contains(root, element)).length;
        const sameIdentity = (id && root.id === id) || (caption && normalize(caption) === normalize(formCaption(root)));
        const score = shared.size / keys.size - Math.min(extras, 10) / 100 + (sameIdentity ? .02 : 0);
        ranked.push([root, score]);
      }
      ranked.sort((a, b) => b[1] - a[1]);
      if (ranked.length && ranked[0][1] !== ranked[1]?.[1]) matches.add(ranked[0][0]);
    }
    return [...matches];
  }

  function pickLayout() {
    return new Promise(resolve => {
      const hint = document.createElement("div");
      hint.dataset.bidbotPicker = "";
      hint.textContent = "Bidbot: select an input on this form · Esc to cancel";
      hint.setAttribute("role", "status");
      Object.assign(hint.style, {
        position: "fixed", left: "50%", top: "12px", transform: "translateX(-50%)",
        zIndex: "2147483647", padding: "8px 12px", borderRadius: "8px",
        background: "#12382f", color: "#fff", font: "14px system-ui", pointerEvents: "none"
      });
      function finish(result) {
        clearTimeout(timeout);
        document.removeEventListener("click", select, true);
        document.removeEventListener("keydown", cancel, true);
        hint.remove();
        resolve(result);
      }
      function cancel(event) {
        if (event.key === "Escape") finish({ error: "Form selection cancelled." });
      }
      function select(event) {
        const field = event.composedPath().find(node => node instanceof Element && node.matches(selector) && relevant(node));
        if (!field) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        const explicit = event.composedPath().find(node => node instanceof Element && node.matches("form,[role=form]"));
        const selected = explicit && layoutOf(explicit, false, Boolean(explicit.id));
        if (selected) return finish({ layout: selected });
        for (let root = parent(field); root; root = parent(root)) {
          const layout = layoutOf(root);
          if (layout?.anchors.length >= 3) return finish({ layout });
        }
        finish({ error: "Select a field in a group with at least three recognizable inputs." });
      }
      const timeout = setTimeout(() => finish({ error: "No field was selected." }), 25000);
      document.addEventListener("click", select, true);
      document.addEventListener("keydown", cancel, true);
      document.body.append(hint);
    });
  }

  const modalSelector = '[role=dialog],[aria-modal=true],dialog[open],.modal.show,.modal.in,.modal-body-main';
  const formSelector = `form,[role=form],.ashby-application-form-container,.ashby-job-posting-right-pane,${modalSelector}`;
  const unrelatedForm = /\b(?:sign[ -]?in|log[ -]?in|newsletter|subscribe|search|forgot password|payment|checkout)\b/i;

  function isUnrelated(root) {
    const heading = deepQuery(root, "h1,h2,h3,legend")[0];
    const submit = deepQuery(root, 'button[type="submit"],input[type="submit"]')
      .filter(visible).map(element => element.textContent || element.value).join(" ");
    const identity = [root.id, root.getAttribute("name"), root.getAttribute("aria-label"),
      root.getAttribute("action")?.split(/[?#]/)[0], heading?.textContent, submit].join(" ");
    return unrelatedForm.test(identity.replace(/[_-]+/g, " ")) ||
      deepQuery(root, 'input[type=password],input[autocomplete^="cc-"]').some(visible);
  }

  function formCaption(root) {
    return clean(refs(root, "aria-labelledby") || root.getAttribute("aria-label") ||
      deepQuery(root, "h1,h2,h3,legend")[0]?.textContent);
  }

  function applicationRoots(strict, layouts, trained = {}, training = false) {
    const step = wizardStep();
    const wizard = step && (/\b(?:apply|application)\b/i.test(location.pathname) ||
      deepQuery(document, "h1,h2").some(heading => /\bapplication\b/i.test(heading.textContent || "")));
    const scopes = deepQuery(document, "form,[role=form]");
    const ashbyForms = deepQuery(document, ".ashby-application-form-container");
    scopes.push(...ashbyForms, ...ashbyForms.map(container => container.closest(".ashby-job-posting-right-pane")).filter(Boolean));
    scopes.push(...deepQuery(document, `main,[role=main],${modalSelector}`), document.body);
    const candidates = [...new Set(scopes)];
    const excludedForms = new Set(candidates.filter(root => root.matches("form,[role=form]") && isUnrelated(root)));
    const fieldsOf = root => fieldsIn(root).filter(element => ![...excludedForms].some(form => contains(form, element)));
    const forms = candidates.filter(root => !excludedForms.has(root)).map(root => {
      const fields = fieldsOf(root);
      const identities = fields.map(element => standardField({ ...semantics(element), label: labelFor(element), kind: element.type }));
      const email = identities.includes("email");
      const name = identities.some(field => ["firstName", "lastName", "fullName"].includes(field));
      const resume = fields.some(isResume);
      const applyHeading = text => /\b(?:easy apply|apply for (?:this|the) (?:job|role|position)|job application|application form|my application)\b/i.test(text || "");
      const application = root.matches('form#application-form, form#application_form, form[data-ui="application-form"], .ashby-application-form-container, .ashby-job-posting-right-pane') ||
        applyHeading(root.getAttribute("aria-label")) ||
        (root.matches(modalSelector) && applyHeading(root.previousElementSibling?.textContent)) ||
        deepQuery(root, "h1,h2,h3,legend,button[type=submit]").some(heading => applyHeading(heading.textContent)) ||
        [...(root.parentElement?.querySelectorAll(":scope > header h2, :scope > h2") || [])].some(heading => applyHeading(heading.textContent)) ||
        (root === document.body && applyHeading(document.title) && identities.includes("firstName") && identities.includes("lastName"));
      const questions = describeFields(root, fields);
      const anchors = questions.filter(layoutKey);
      const supplemental = root.matches("form,[role=form]") &&
        anchors.length > 0;
      const learnable = anchors.filter(field => !excluded(field));
      const known = (learnable.length >= 2 || (supplemental && learnable.some(field => !standardField(field)))) &&
        learnable.every(field => trainedField(trained, field));
      return { root, fields, supplemental,
        eligible: known || (training && supplemental) || (email && name && (!strict || resume || application)) ||
          (resume && (email || name || application)) ||
          (application && root.matches(formSelector) && questions.some(layoutKey)) ||
          (wizard && root.matches("form,[role=form],main,[role=main]") && fields.some(field => layoutKey(describe(root, field, fields)))) };
    });
    const primary = forms.filter(item => item.eligible && item.root.matches(formSelector));
    const selected = primary.length ? [...primary, ...forms.filter(item => !item.eligible && item.supplemental &&
      primary.some(other => (item.root.parentElement && other.root.parentElement === item.root.parentElement) ||
        (item.root.closest("main,[role=main],[role=dialog]") &&
          item.root.closest("main,[role=main],[role=dialog]") === other.root.closest("main,[role=main],[role=dialog]"))))] :
      forms.filter(item => item.eligible);
    let roots = [...new Set([...selected.map(item => item.root), ...matchLayouts(layouts).filter(root => !excludedForms.has(root))])];
    const dialogs = roots.filter(root => root.matches(modalSelector) && visible(root));
    if (dialogs.length) roots = roots.filter(root => dialogs.some(dialog => contains(dialog, root)));
    return roots.filter(root => {
      const nested = roots.filter(other => other !== root && contains(root, other));
      return !nested.length || fieldsOf(root).some(element => !nested.some(other => contains(other, element)));
    });
  }

  function destinations() {
    const links = [...document.querySelectorAll("a[href]")].filter(link => visible(link) &&
      /^(?:apply|apply (?:now|here|for (?:this|the) (?:job|role|position))|start application|go to application)[\s→»]*$/i.test(
        clean(link.innerText || link.getAttribute("aria-label"))
      )
    ).map(link => link.href);
    const frames = [...document.querySelectorAll("iframe[src]")].filter(frame => visible(frame) &&
      /\b(?:apply|application|ashby|greenhouse|lever|workable)\b/i.test([frame.title, frame.src].join(" "))
    ).map(frame => frame.src);
    return [...new Set([...links, ...frames])].filter(href => {
      const url = new URL(href);
      return /^https?:$/.test(url.protocol) && !url.username && !url.password &&
        (url.origin !== location.origin || url.pathname !== location.pathname || url.search !== location.search);
    });
  }

  function radioDetails(root, element, fields) {
    const boundary = element.closest('fieldset,[role="radiogroup"]');
    const nodes = fields.filter(node => node.type === "radio" && node.form === element.form &&
      node.getRootNode() === element.getRootNode() && (element.name ? node.name === element.name : node === element) &&
      (!boundary || node.closest('fieldset,[role="radiogroup"]') === boundary));
    const optionLabels = new Set(nodes.flatMap(node => [...node.labels]));
    const choices = nodes.map(node => ({ node, text: clean([...node.labels].map(labelText).join(" ") ||
      labelFor(node) || (node.hasAttribute("value") ? node.value : "")) })).filter(choice => choice.text);
    const choiceNames = new Set(choices.map(choice => normalize(choice.text)));
    let group = parent(element);
    while (group && !nodes.every(node => contains(group, node))) group = parent(group);
    group ||= root;
    for (let layer = 0, container = group; container && layer < 4 && contains(root, container); layer++, container = parent(container)) {
      if (fields.some(node => node.type === "radio" && !nodes.includes(node) && contains(container, node))) break;
      const caption = container.querySelector(':scope > legend, :scope > [data-question-label], :scope > .question-label, :scope > .control-label, :scope > h2, :scope > h3, :scope > h4');
      const preceding = container.previousElementSibling;
      const labels = [
        refs(container, "aria-labelledby"), container.getAttribute("aria-label"), caption && labelText(caption),
        ...[...container.querySelectorAll(":scope > label, :scope > strong, :scope > p")].filter(node => !optionLabels.has(node)).map(labelText),
        ...[...container.querySelectorAll(":scope > div, :scope > span")].filter(node =>
          !node.querySelector("input,button,select,textarea") && /[?*]\s*$/.test(clean(node.textContent))).map(labelText),
        preceding?.matches("label,legend,[data-question-label],.question-label,.control-label,strong,h2,h3,h4") &&
          !optionLabels.has(preceding) ? labelText(preceding) : ""
      ];
      const label = labels.map(clean).find(text => text && !choiceNames.has(normalize(text)));
      if (label) return { label, nodes, choices, group: container };
    }
    return { label: "", nodes, choices, group };
  }

  function describe(root, element, fields = fieldsIn(root)) {
    let label = labelFor(element);
    let kind = ["number", "month"].includes(element.type) ? element.type :
      element.tagName.toLowerCase() === "textarea" ? "textarea" : "text";
    let choices = [];
    let nodes = [element];
    let radioGroup;
    const ashby = ashbyGroup(element);
    const yesno = ashby?.matches(".ashby-application-form-input-yesno");
    const title = ashbyTitle(yesno ? ashby.parentElement : ashby);

    if (title && ["checkbox", "radio"].includes(element.type)) {
      kind = yesno ? "toggle" : element.type === "checkbox" ? "multi" : "radio";
      label = clean(labelText(title));
      nodes = [...ashby.querySelectorAll(`input[type=${element.type}]`)].filter(relevant);
      const controls = yesno ? [...ashby.querySelectorAll("button[data-option][aria-pressed]")].filter(node =>
        visible(node) && !node.disabled && (!node.form || node.type === "button")) : nodes;
      choices = controls.map(node => ({ text: yesno ? clean(node.textContent) : labelFor(node), node })).filter(choice => choice.text);
    } else if (element.matches("select")) {
      kind = element.multiple ? "unsupported" : "select";
      choices = [...element.options].filter(option => option.value && !option.matches(":disabled,[hidden]") &&
        !isPlaceholder(option.label))
        .map(option => ({ text: clean(option.label), node: option }));
    } else if (element.matches(customSelector)) {
      kind = "custom";
    } else if (element.type === "radio") {
      kind = "radio";
      ({ label, nodes, choices, group: radioGroup } = radioDetails(root, element, fields));
    } else if (element.type === "checkbox") {
      kind = "checkbox";
      const group = element.closest('fieldset,[role="group"]');
      const prompt = group && clean(refs(group, "aria-labelledby") || group.getAttribute("aria-label") ||
        group.querySelector(":scope > legend")?.textContent);
      if (prompt && element.name) {
        const siblings = fields.filter(node => node.type === "checkbox" && node.name === element.name &&
          node.form === element.form && node.closest('fieldset,[role="group"]') === group);
        const options = siblings.map(node => ({ node, text: labelFor(node) }));
        if (options.length > 1 && options.every(option => option.text) &&
            new Set(options.map(option => normalize(option.text))).size === options.length) {
          kind = "multi";
          label = prompt;
          nodes = siblings;
          choices = options;
        }
      }
    } else if (element.type === "file") {
      kind = "file";
      label = resumeLabel(element);
    } else if (!["text", "email", "tel", "url", "number", "month", "textarea"].includes(element.type)) {
      kind = "unsupported";
    }

    const group = element.closest("fieldset, section, [role=group]");
    const section = group && clean(refs(group, "aria-labelledby") || group.getAttribute("aria-label") ||
      group.querySelector(":scope > legend, :scope > h2, :scope > h3, :scope > h4")?.textContent);
    const context = title?.parentElement;
    return { ...semantics(element), label, kind, choices, nodes, element, section,
      help: clean((element.getAttribute("aria-describedby") || "").split(/\s+/).filter(Boolean)
        .filter(id => !/\berror\b/i.test(id) && !(element.getAttribute("aria-errormessage") || "").split(/\s+/).includes(id))
        .map(id => findId(element, id)?.textContent).join(" ").trim() ||
        context?.querySelector(":scope > .ashby-application-form-question-description")?.textContent),
      numeric: kind === "number" || ["numeric", "decimal"].includes(element.inputMode) ||
        /\\d|\[0-9\]/.test(element.pattern || ""),
      required: nodes.some(node => node.required || node.getAttribute("aria-required") === "true") ||
        radioGroup?.getAttribute("aria-required") === "true" ||
        Boolean(title && ([...title.classList].some(name => name.startsWith("_required_")) || title.getAttribute("data-required") === "true")) ||
        /(?:\*|\(required\))\s*$/.test(label) };
  }

  const selectControl = element => element.closest(".select__control");

  function keyEvent(element, type, key) {
    element.dispatchEvent(new KeyboardEvent(type, { key, code: key, bubbles: true, cancelable: true, composed: true }));
  }

  async function customChoices(element, query) {
    if (element.matches("button") && element.form && element.type === "submit") return [];
    if (element.getAttribute("aria-expanded") !== "true") {
      if (selectControl(element)) {
        element.focus();
        keyEvent(element, "keydown", "ArrowDown");
        await wait(0);
        if (element.getAttribute("aria-expanded") !== "true") keyEvent(element, "keyup", "ArrowDown");
      } else element.click();
    }
    if (query && selectControl(element) && element instanceof HTMLInputElement) {
      setNative(element, "value", query, ["input"]);
    }
    for (let attempt = 0; attempt < (query ? 20 : 8); attempt++) {
      const ids = [element.getAttribute("aria-controls"), element.getAttribute("aria-owns")]
        .filter(Boolean).flatMap(value => value.split(/\s+/));
      const lists = [...new Set(ids.map(id => findId(element, id)).filter(visible))];
      const list = lists.length === 1 && lists[0].getAttribute("role") === "listbox" ? lists[0] : null;
      const choices = [...(list?.querySelectorAll("[role=option]") || [])]
        .filter(option => visible(option) && option.getAttribute("aria-disabled") !== "true" &&
          !option.closest("a[href], button:not([type=button])"))
        .map(option => ({ node: option, text: clean(option.getAttribute("aria-label") || option.innerText) }));
      if (choices.length) return choices;
      await wait(50);
    }
    return [];
  }

  function closeCustom(element) {
    if (element.getAttribute("aria-expanded") === "true") {
      keyEvent(element, "keydown", "Escape");
      if (element.getAttribute("aria-expanded") === "true") keyEvent(element, "keyup", "Escape");
      if (element.getAttribute("aria-expanded") === "true" && element.matches("button")) element.click();
      else if (element.getAttribute("aria-expanded") === "true") element.blur();
    }
  }

  function current(field) {
    if (field.kind === "toggle") return field.choices.some(({ node }) => node.getAttribute("aria-pressed") === "true");
    if (field.kind === "multi") return field.choices.some(({ node }) => node.checked);
    if (field.kind === "radio") return field.nodes.some(node => node.checked || radioSurface(node)?.getAttribute("aria-checked") === "true");
    if (field.kind === "checkbox") return field.element.checked;
    if (field.kind === "file") return field.element.files[0]?.name;
    if (field.kind === "custom") {
      const element = field.element;
      const value = clean(selectControl(element)?.querySelector(".select__single-value")?.textContent ||
        element.getAttribute("aria-valuetext") || element.value || element.innerText);
      return isPlaceholder(value) ? "" : value;
    }
    if (field.kind === "select") {
      const option = field.element.selectedOptions[0];
      if (!option || option.matches(":disabled,[hidden]") || isPlaceholder(option.label)) return "";
    }
    if (field.element.type === "tel" && /^\+\d{1,3}$/.test(field.element.value.trim())) return "";
    return field.element.value;
  }

  const excludedAnswer = /\b(?:certify|attest|agree|consent|acknowledge|password|passcode|dob|date of birth|birth date|ssn|social security|passport|driver.s license|tax id|national id|captcha)\b/i;
  const invalid = field => field.nodes.some(node => node.getAttribute("aria-invalid") === "true" ||
    (field.kind === "multi" ? node.validity?.customError : node.validity?.valid === false));

  function verifiedKey(field) {
    const label = normalize(field.label).replace(/[?*:：\s]+$/g, "");
    const identifier = field.name || field.id;
    if (!label && !identifier) return;
    return JSON.stringify([label || normalize(identifier), normalize(field.section), field.kind]);
  }

  function fieldMetadata(field) {
    return { tag: field.element.localName, type: field.type, name: field.name, id: field.id, kind: field.kind,
      label: field.label, autocomplete: field.autocomplete,
      options: field.choices.map(({ text, node }) => ({ label: text, tag: node.localName, name: node.getAttribute("name"),
        value: node.getAttribute("value") || node.getAttribute("data-option") })) };
  }

  const trainedField = (trained, field) => trained[trainingKey(field)];

  function excluded(field) {
    return excludedAnswer.test([field.label, field.name, field.id, field.section, field.autocomplete]
      .join(" ").replace(/[_-]+/g, " "));
  }

  function fieldsAcross(roots) {
    const owners = [...roots].sort((a, b) => contains(a, b) ? 1 : contains(b, a) ? -1 : 0);
    const seen = new Set();
    const excluded = deepQuery(document, "form,[role=form]").filter(isUnrelated);
    const entries = owners.flatMap(root => {
      const owned = fieldsIn(root).filter(element => !seen.has(element) &&
        !excluded.some(form => element.form === form || contains(form, element)));
      const fields = describeFields(root, owned);
      for (const field of fields) field.nodes.forEach(node => seen.add(node));
      const heading = formCaption(root);
      const identity = root.id || root.getAttribute("name") || heading ||
        JSON.stringify(fields.map(layoutKey).filter(Boolean).sort());
      const caption = heading || root.id || root.getAttribute("name") || `Form ${roots.indexOf(root) + 1}`;
      return fields.map(field => ({ root, field, identity, caption, key: verifiedKey(field) }));
    });
    const counts = new Map();
    for (const entry of entries) {
      if (entry.key) counts.set(entry.key, (counts.get(entry.key) || 0) + 1);
    }
    const scoped = new Map();
    for (const entry of entries) {
      entry.duplicate = counts.get(entry.key) > 1;
      if (entry.duplicate) {
        entry.key = JSON.stringify(["form", entry.identity, entry.key]);
        scoped.set(entry.key, (scoped.get(entry.key) || 0) + 1);
      }
    }
    return entries.map(entry => ({ ...entry, ambiguous: scoped.get(entry.key) > 1 }));
  }

  function verifiedExample(records, key, field, exact = false) {
    if (Object.hasOwn(records, key)) return records[key];
    if (exact) return undefined;
    const matches = Object.values(records).filter(({ field: saved } = {}) =>
      saved && field.label && normalize(saved.label) === normalize(field.label) &&
      saved.kind === field.kind && saved.tag === field.element.localName &&
      ((field.id && saved.id === field.id) || (field.name && saved.name === field.name)));
    return matches.length === 1 ? matches[0] : undefined;
  }

  function captureAnswers(expectedUrl, layouts, trained, training) {
    if (page() !== expectedUrl) return { error: "The application changed. Read its answers again." };
    let roots = applicationRoots(true, layouts, trained, training);
    if (!roots.length && training) roots = applicationRoots(false, [], trained, true);
    if (!roots.length) return { needsSelection: true, step: wizardStep() };
    const answers = [];
    const entries = fieldsAcross(roots);
    const fields = [];
    for (const { field, key, ambiguous, caption, root } of entries) {
      const element = field.element;
      const blocked = excluded(field);
      const signature = blocked ? null : trainingKey(field);
      const metadata = fieldMetadata(field);
      const context = trainingContext(field, formCaption(root));

      let value;
      if (blocked) {
        value = undefined;
      } else if (field.kind === "toggle") {
        value = field.choices.find(({ node }) => node.getAttribute("aria-pressed") === "true")?.text;
      } else if (field.kind === "multi") {
        value = field.choices.filter(({ node }) => node.checked).map(choice => choice.text).sort();
      } else if (field.kind === "radio") {
        value = field.choices.find(({ node }) => node.checked || radioSurface(node)?.getAttribute("aria-checked") === "true")?.text;
      } else if (field.kind === "select") {
        if (current(field)) value = element.selectedOptions[0]?.label.trim();
      } else if (field.kind === "custom") {
        value = clean(selectControl(element)?.querySelector(".select__single-value")?.textContent ||
          element.getAttribute("aria-valuetext") ||
          element.getAttribute("aria-controls")?.split(/\s+/).map(id =>
            findId(element, id)?.querySelector('[role="option"][aria-selected="true"]')?.textContent
          ).find(Boolean));
      } else if (field.kind === "checkbox") {
        value = element.checked ? "Checked" : "Unchecked";
      } else {
        value = current(field)?.trim();
      }
      const reusableValue = key && !blocked && !invalid(field) && !["unsupported", "checkbox", "file"].includes(field.kind) &&
        value?.length && value.length <= 4000 && (Array.isArray(value) || !isPlaceholder(value));
      if (training) {
        const previewValue = !blocked && field.kind === "custom" && !value ? clean(element.value) : value;
        fields.push({ signature, context, field: metadata, formLabel: roots.length > 1 ? caption : "",
          value: previewValue?.length ? previewValue : null, saveValue: Boolean(signature && reusableValue), blocked });
      }
      if (!reusableValue) continue;
      if (!key || (ambiguous && !training)) continue;
      answers.push({ key, context, signature,
        label: field.label || field.name || field.id, formLabel: roots.length > 1 ? caption : "", value, metadata,
        reusable: Boolean(field.label) });
    }
    return { step: wizardStep(), forms: roots.length, fields, layouts: roots.map(root =>
      layoutOf(root, true, root.matches("form,[role=form]") || Boolean(root.id),
        entries.filter(entry => entry.root === root).map(entry => entry.field))).filter(Boolean), answers };
  }

  function setNative(element, property, value, events = ["input", "change"]) {
    const prototypes = [HTMLInputElement.prototype, HTMLSelectElement.prototype, HTMLTextAreaElement.prototype];
    const prototype = prototypes.find(candidate => candidate.isPrototypeOf(element));
    Object.getOwnPropertyDescriptor(prototype, property).set.call(element, value);
    for (const type of events) element.dispatchEvent(new Event(type, { bubbles: true, composed: true }));
  }

  function put(field, result, resume) {
    const element = field.element;
    if (result.resume) {
      if (!resume) return null;
      const extensions = element.accept.toLowerCase().split(",").map(value => value.trim()).filter(Boolean);
      if (extensions.length && !extensions.some(value =>
        value.startsWith(".") ? resume.name.toLowerCase().endsWith(value) :
          value.endsWith("/*") ? resume.type.startsWith(value.slice(0, -1)) : resume.type === value
      )) return null;
      const transfer = new DataTransfer();
      transfer.items.add(new File([new Uint8Array(resume.bytes)], resume.name, { type: resume.type }));
      setNative(element, "files", transfer.files);
      return () => current(field) === resume.name;
    }
    if (field.kind === "multi") {
      const selected = new Set(result.value);
      const all = () => field.choices.every(({ node, text }) => node.isConnected && node.checked === selected.has(text));
      for (const { node, text } of field.choices) {
        if (node.checked !== selected.has(text)) ([...node.labels].find(visible) || node).click();
      }
      return all;
    }
    const choice = field.choices.find(option => option.text === result.value);
    if (field.kind === "toggle") {
      choice.node.click();
      return () => choice.node.getAttribute("aria-pressed") === "true";
    }
    if (field.kind === "select") {
      setNative(element, "selectedIndex", choice.node.index);
      return () => element.selectedOptions[0] === choice.node;
    }
    if (field.kind === "radio") {
      const label = [...choice.node.labels].find(visible);
      (visible(choice.node) ? choice.node : label || choice.node).click();
      return () => choice.node.checked || radioSurface(choice.node)?.getAttribute("aria-checked") === "true";
    }
    if (field.kind === "custom") {
      choice.node.click();
      return () => normalize(current(field)) === normalize(choice.text) ||
        choice.node.getAttribute("aria-selected") === "true";
    }
    setNative(element, "value", result.value);
    return () => element.value === result.value;
  }

  const page = () => location.href;

  function uploadWidget(input) {
    return input.closest('[data-role="illustrated-input"]') ||
      (workableResume(input) ? input.closest('[data-ui="section"]') : null) ||
      input.parentElement?.parentElement;
  }

  function uploadNodes(widget) {
    return [...(widget?.querySelectorAll('[role=status],[aria-live],a[href]') || [])].filter(visible);
  }

  async function checkUpload(token) {
    const uploads = pendingUploads.get(token);
    if (!uploads?.length || uploads.some(upload => !upload.widget)) return false;
    const pending = new Set(uploads);
    for (let attempt = 0; attempt < 15; attempt++) {
      for (const upload of pending) {
        if (page() !== upload.url || !upload.widget.isConnected) return false;
        const received = uploadNodes(upload.widget).some(node => {
          const text = clean(node.textContent);
          if (!text.toLowerCase().includes(upload.name.toLowerCase()) ||
              upload.previous.get(node) === text || /\b(?:failed|error|could not|unable|not completed|not uploaded)\b/i.test(text)) return false;
          return /\b(?:uploaded successfully|successfully uploaded|upload (?:is )?complete(?:d)?)\b/i.test(text);
        });
        if (received) pending.delete(upload);
      }
      if (!pending.size) return true;
      await wait(350);
    }
    return false;
  }

  const pendingUploads = globalThis.bidbotPendingUploads ||= new Map();

  function inspect(strict, layouts, trained) {
    return { url: page(), step: wizardStep(), hasForm: applicationRoots(strict, layouts, trained).length > 0, links: destinations() };
  }

  async function fill({ url, step, profile, overrides, learned = {}, verifiedForm = {}, verifiedSite = {}, trained = {}, posting, resume, strict, layouts, uploadToken }) {
    if (page() !== url) return { error: "The page changed. Run autofill again on the application form." };
    if (step?.number !== wizardStep()?.number) return { error: "The application step changed. Run autofill again on this step." };
    let roots = applicationRoots(strict, layouts, trained);
    if (!roots.length) return { error: "No supported application form is visible." };
    const applied = new Set();
    const invalidFields = new Map();
    let review = new Map();
    let filled = 0;
    let kept = 0;
    let attachment;
    const uploads = [];
    const drafts = new Map();
    const learnedFields = (layouts || []).flatMap(layout => layout.fields || []);
    for (let pass = 0; pass < 5; pass++) {
      if (pass) roots = applicationRoots(strict, layouts, trained);
      if (page() !== url || step?.number !== wizardStep()?.number || !roots.some(root => root.isConnected)) {
        return { error: "The form changed after some fields may have been filled. Review the page and run autofill again." };
      }
      let changed = false;
      review = new Map();
      for (const { field, key: confirmedKey, duplicate, ambiguous, caption, root } of fieldsAcross(roots.filter(root => root.isConnected))) {
        const element = field.element;
        if (page() !== url) return { error: "The page changed during autofill. Review the page before continuing." };
        if (!element.isConnected || !relevant(element)) continue;
        const bindings = new Set(learnedFields.filter(saved => saved.profileField && saved.tag === element.localName &&
          saved.kind === field.kind && normalize(saved.label) === normalize(field.label) &&
          ((field.name && saved.name === field.name) || (field.id && saved.id === field.id))).map(saved => saved.profileField));
        const standard = standardField(field) || (bindings.size === 1 ? [...bindings][0] : undefined);
        const identifier = field.label || element.name || element.id || field.autocomplete || "";
        if (applied.has(element)) continue;
        if (field.kind === "unsupported" || (!identifier && !standard)) {
          if (field.required) review.set(element, { label: field.label || "Unlabeled required field", reason: "Fill this field directly." });
          continue;
        }
        if (current(field)) {
          if (invalid(field)) {
            review.set(element, { label: field.label, reason: "Check the existing value and any form validation message." });
            continue;
          }
          if (field.kind === "file" && resume && /\b(?:r[eé]sum[eé]|cv)\b/i.test(field.label) && current(field) !== resume.name) {
            review.set(element, { label: field.label, reason: "The attached resume differs from the saved resume. Check the file." });
            if (uploadToken) uploads.push({ widget: null });
            continue;
          }
          kept++;
          field.nodes.forEach(node => applied.add(node));
          continue;
        }
        const blocked = excluded(field);
        const verified = !ambiguous && !blocked;
        const formExample = verified && verifiedExample(verifiedForm, confirmedKey, field, duplicate);
        const training = !blocked && trainedField(trained, field);
        const context = trainingContext(field, formCaption(root));
        const query = field.kind === "custom" && standard === "city" && profile.city;
        if (field.kind === "custom" && !blocked) {
          field.choices = await customChoices(element, query);
        }
        const options = field.choices.map(choice => choice.text);
        const key = JSON.stringify([duplicate ? confirmedKey : field.label ? normalize(field.label) : confirmedKey || normalize(identifier),
          normalize(field.help), field.kind, options.map(normalize).sort()]);
        const learnedKey = JSON.stringify([duplicate ? confirmedKey : field.label ? normalize(field.label).replace(/[?*:：\s]+$/g, "") : confirmedKey || normalize(identifier),
          normalize(field.help), normalize(field.section), field.kind, options.map(normalize).sort()]);
        const question = { ...field, options, key, profileField: standard };
        const siteExample = verified && verifiedExample(verifiedSite, confirmedKey, field, duplicate);
        const scoped = ambiguous ? undefined : (verified ? formExample?.value ?? formExample : undefined) ?? overrides[key] ??
          (verified && siteExample ? siteExample.value ?? siteExample : undefined) ?? learned[learnedKey];
        const learnedAnswer = trainedAnswer(training, context, options, posting);
        const conflicting = scoped === undefined && learnedAnswer.ambiguous;
        const approved = scoped ?? learnedAnswer.value;
        const storedAnswers = approved === undefined ? {} : { [key]: approved };
        const result = conflicting ? { reason: "Multiple saved answers fit this question. Choose the answer for this application." } :
          ["custom", "select", "radio", "toggle", "multi"].includes(field.kind) && !options.length
          ? { reason: approved === undefined ? "Could not read the available choices." :
            "A saved answer matched this question, but Bidbot could not read the dropdown choices." }
          : resolve(question, profile, storedAnswers);
        if (result.reason) {
          if (field.kind === "custom") {
            if (query && selectControl(element) && element.value === query) setNative(element, "value", "", ["input"]);
            closeCustom(element);
          }
          if (conflicting || ["textarea", "custom"].includes(field.kind) || field.required || /salary|compensation/i.test(field.label) || options.length || !field.label) {
            const signature = !blocked && trainingKey(field);
            const canSave = !ambiguous && Boolean(signature) && !["file", "checkbox"].includes(field.kind) &&
                (!["custom", "select", "radio", "toggle", "multi"].includes(field.kind) || options.length > 0);
            review.set(element, { label: identifier || standard, formLabel: roots.length > 1 ? caption : "", key, learnedKey, confirmedKey, options,
              reason: result.reason,
              canSave, signature, context, multiple: field.kind === "multi", field: fieldMetadata(field),
              reusable: Boolean(confirmedKey),
              suggestible: canSave && verified && !conflicting && approved === undefined && !standard });
          }
          continue;
        }
        if (!element.isConnected || page() !== url) {
          return { error: "The form changed during autofill. Review the page before continuing." };
        }
        const widget = result.resume && uploadToken ? uploadWidget(element) : null;
        const previous = widget ? new Map(uploadNodes(widget).map(node => [node, clean(node.textContent)])) : null;
        const verify = put(field, result, resume);
        if (verify && result.resume) {
          attachment = resume.name;
        }
        if (field.kind === "custom") closeCustom(element);
        await wait(40);
        const rejected = !element.isConnected || invalid(field);
        field.nodes.forEach(node => applied.add(node));
        if (!verify || !verify() || rejected) {
          if (result.resume && uploadToken) uploads.push({ widget: null });
          invalidFields.set(element, { label: field.label, reason: result.resume ?
            "Check the resume attachment or upload the file manually." : "Check the value and any form validation message." });
          changed ||= Boolean(verify);
          continue;
        }
        if (result.resume && uploadToken) uploads.push({ url, widget, name: resume.name, previous });
        filled++;
        changed = true;
        if (result.draft) drafts.set(key, { label: field.label, value: result.value });
      }
      if (!changed) break;
      if (pass < 4) await wait(175);
    }
    if (uploadToken && attachment) {
      pendingUploads.clear();
      pendingUploads.set(uploadToken, uploads);
    }
    return { step, forms: roots.length, filled, kept, attachment, review: [...review.values(), ...invalidFields.values()], drafts: [...drafts.values()] };
  }

  globalThis.bidbotForm = { inspect, fill, checkUpload, captureAnswers, pickLayout, wizardStep };
})();
