(() => {
  const { normalize, resolve, standardField, resumeIdentity, trainingKey, findTrainedField, trainedAnswer } = globalThis.bidbotAnswers;
  const customSelector = "[role=combobox], [aria-haspopup=listbox]";
  const editorSelector = '[contenteditable=""], [contenteditable=true], [contenteditable=plaintext-only]';
  const ariaChoiceSelector = "[role=radiogroup], [role=listbox], [role=checkbox], [role=switch]";
  const buttonChoiceSelector = 'button[type=button][aria-pressed], [role=button][aria-pressed], [role=radio]';
  const selector = ["input", "textarea", "select", customSelector, editorSelector, ariaChoiceSelector, buttonChoiceSelector].join(", ");
  const ignored = new Set(["button", "submit", "reset", "image", "hidden", "password"]);
  const inputTypes = new Set(["text", "email", "tel", "url", "search", "number", "month", "date", "datetime-local",
    "week", "time", "range", "color", "textarea"]);
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const clean = text => (text || "").replace(/\s+/g, " ").trim();
  const isPlaceholder = text => {
    const label = clean(text).replace(/^[\s\[(\-–—*]+|[\s\])\-–—*.…:]+$/g, "");
    return !label || /^(?:please )?(?:(?:select|choose|pick)(?:\s+[^.?!]+)?|make a selection|no selection)$/i.test(label);
  };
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
    const labelled = (element.getAttribute("aria-labelledby") || "").split(/\s+/)
      .map(id => id && findId(element, id)).filter(node => node && node !== element).map(labelText).join(" ");
    const direct = labelled || element.getAttribute("aria-label") ||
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
    const group = element.closest("fieldset,[role=group]");
    if (group && deepQuery(group, selector).length === 1) {
      const legend = group.querySelector(":scope > legend");
      if (legend) return clean(labelText(legend));
    }
    return clean(element.getAttribute("placeholder") || element.getAttribute("aria-placeholder"));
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
    (element.type === "button" && element.matches([customSelector, buttonChoiceSelector, "[role=checkbox],[role=switch]"].join(",")))) &&
    !element.matches(":disabled,[aria-disabled=true],[readonly],[aria-readonly=true]") &&
    !element.closest('[role=search],search,[role=searchbox],datalist') &&
    !/(?:^|\s)(?:current-password|new-password|one-time-code|cc-\S+)(?:\s|$)/i.test(element.autocomplete || "") &&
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
    return elements.filter(element => {
      if (!relevant(element)) return false;
      if (element.matches("select")) return true;
      if (element.matches(buttonChoiceSelector) && !element.matches("input")) {
        if (ashbyGroup(element) || element.closest('[role=radiogroup],[role=listbox],a[href]') ||
            element.querySelector("input") || !element.closest("fieldset,[role=group]")) return false;
      }
      if (element.matches(customSelector) && [...element.querySelectorAll("select")].some(relevant)) return false;
      const combo = element.closest("[role=combobox]");
      if (combo && combo !== element) return false;
      if (element.matches(ariaChoiceSelector) && element.querySelector("input:not([type=hidden]),select")) return false;
      if (element.matches("[role=listbox]") && element.id && deepQuery(root, customSelector).some(control =>
        [control.getAttribute("aria-controls"), control.getAttribute("aria-owns")].some(ids =>
          ids?.split(/\s+/).includes(element.id)))) return false;
      return !element.matches(editorSelector) || (element.isContentEditable && !element.parentElement?.isContentEditable);
    });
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

  function recognizable(field) {
    if (field.kind === "file") return isResume(field.element);
    return field.kind !== "unsupported" && Boolean(standardField(field) || trainingKey(field));
  }

  function pickField() {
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
        finish({ field });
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

  function selectedForm(field) {
    if (!field?.isConnected || !relevant(field)) return;
    if (field.form) return field.form;
    for (let root = parent(field); root; root = parent(root)) {
      if (root.matches(formSelector) || root.matches("main,[role=main],body") ||
          describeFields(root).filter(recognizable).length >= 3) return root;
    }
  }

  function applicationRoots(strict, trained = {}, training = false) {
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
      const questions = describeFields(root, fields).filter(recognizable);
      const supplemental = root.matches("form,[role=form]") && questions.length > 0;
      const learnable = questions.filter(field => !excluded(field));
      // A new screening question must not hide the previously trained ones in this form.
      const known = (supplemental && learnable.some(field => field.kind !== "file" &&
        (!standardField(field) || field.kind === "select") && findTrainedField(trained, field))) ||
        (learnable.length >= 2 && learnable.every(field => findTrainedField(trained, field)));
      return { root, fields, supplemental,
        eligible: known || (training && supplemental) || (email && name && (!strict || resume || application)) ||
          (resume && (email || name || application)) ||
          (application && root.matches(formSelector) && questions.length > 0) ||
          (wizard && root.matches("form,[role=form],main,[role=main]") && questions.length > 0) };
    });
    const primary = forms.filter(item => item.eligible && item.root.matches(formSelector));
    const selected = primary.length ? [...primary, ...forms.filter(item => !item.eligible && item.supplemental &&
      primary.some(other => (item.root.parentElement && other.root.parentElement === item.root.parentElement) ||
        (item.root.closest("main,[role=main],[role=dialog]") &&
          item.root.closest("main,[role=main],[role=dialog]") === other.root.closest("main,[role=main],[role=dialog]"))))] :
      forms.filter(item => item.eligible);
    let roots = selected.map(item => item.root);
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

  function nativeOptions(element) {
    return [...element.options].filter(option => option.value && !option.matches(":disabled") &&
      !option.closest("[hidden],[aria-hidden=true],optgroup[disabled]"))
      .map(node => ({ node, text: clean(node.label) || clean(node.textContent) || clean(node.value) }))
      .filter(choice => !isPlaceholder(choice.text));
  }

  function ariaOptions(root, role) {
    return [...root.querySelectorAll("[role=" + role + "]")]
      .filter(node => visible(node) && !node.matches(":disabled,[aria-disabled=true]") &&
        !node.closest("a[href],button:not([type=button])"))
      .map(node => ({ node, text: clean(refs(node, "aria-labelledby") || node.getAttribute("aria-label") || node.innerText) }))
      .filter(choice => choice.text && !isPlaceholder(choice.text));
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
      kind = element.multiple ? "multi" : "select";
      choices = nativeOptions(element);
    } else if (element.matches("[role=radiogroup],[role=listbox]")) {
      const radio = element.matches("[role=radiogroup]");
      kind = radio ? "radio" : element.getAttribute("aria-multiselectable") === "true" ? "multi" : "select";
      choices = ariaOptions(element, radio ? "radio" : "option");
      label ||= clean(element.querySelector(":scope > legend")?.textContent);
    } else if (element.matches(buttonChoiceSelector) && !element.matches("input")) {
      const group = element.closest("fieldset,[role=group]");
      nodes = fields.filter(node => node.matches(buttonChoiceSelector) && !node.matches("input") &&
        node.closest("fieldset,[role=group]") === group);
      label = clean(refs(group, "aria-labelledby") || group.getAttribute("aria-label") ||
        group.querySelector(":scope > legend")?.textContent);
      choices = nodes.map(node => ({ node, text: clean(node.getAttribute("aria-label") || node.innerText) }));
      const binary = choices.length === 2 && choices.every(choice => /^(yes|no)$/i.test(choice.text));
      kind = !label || choices.some(choice => !choice.text) ? "unsupported" :
        element.matches("[role=radio]") ? "radio" : binary ? "toggle" : "multi";
    } else if (element.matches(customSelector) && !element.list) {
      kind = "custom";
    } else if (element.type === "radio") {
      kind = "radio";
      ({ label, nodes, choices, group: radioGroup } = radioDetails(root, element, fields));
    } else if (element.type === "checkbox" || element.matches("[role=checkbox],[role=switch]")) {
      kind = "checkbox";
      label ||= clean(element.innerText);
      const group = element.closest('fieldset,[role="group"]');
      const prompt = group && clean(refs(group, "aria-labelledby") || group.getAttribute("aria-label") ||
        group.querySelector(":scope > legend")?.textContent);
      if (prompt) {
        const siblings = fields.filter(node => (node.type === "checkbox" || node.matches("[role=checkbox]")) &&
          node.name === element.name && node.form === element.form && node.closest('fieldset,[role="group"]') === group);
        const options = siblings.map(node => ({ node, text: labelFor(node) || clean(node.innerText) }));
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
    } else if (element.isContentEditable) {
      kind = "contenteditable";
    } else if (!inputTypes.has(element.type)) {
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
      const choices = list ? ariaOptions(list, "option") : [];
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

  function selected(node) {
    return node.selected || node.checked || node.matches('[aria-selected=true],[aria-checked=true],[aria-pressed=true]') ||
      radioSurface(node)?.getAttribute("aria-checked") === "true";
  }

  // Preview, replay and post-fill validation must read the same displayed answer.
  function current(field) {
    const { element, kind, choices } = field;
    if (kind === "multi") {
      const values = choices.filter(({ node }) => selected(node)).map(choice => choice.text).sort();
      return values.length ? values : undefined;
    }
    if (["select", "radio", "toggle"].includes(kind)) {
      if (element.matches("select")) {
        const choice = element.selectedOptions[0];
        return choices.find(({ node }) => node === choice)?.text;
      }
      return choices.find(({ node }) => selected(node))?.text;
    }
    if (kind === "checkbox") return selected(element) ? "Checked" : "";
    if (kind === "file") return element.files[0]?.name;
    if (kind === "contenteditable") return element.innerText.trim();
    if (kind === "custom") {
      const value = clean(selectControl(element)?.querySelector(".select__single-value")?.textContent ||
        element.getAttribute("aria-valuetext") || element.getAttribute("aria-controls")?.split(/\s+/).map(id =>
          findId(element, id)?.querySelector('[role="option"][aria-selected="true"]')?.textContent
        ).find(Boolean) || element.value || element.innerText);
      return isPlaceholder(value) ? "" : value;
    }
    if (element.type === "tel" && /^\+\d{1,3}$/.test(element.value.trim())) return "";
    return element.value;
  }

  function implicitDefault(element) {
    if (element.matches(":user-valid,:user-invalid")) return false;
    if (element.type === "select-one") {
      return !element.querySelector("option[selected]") &&
        element.selectedOptions[0] === [...element.options].find(option => !option.matches(":disabled"));
    }
    if (["range", "color"].includes(element.type) && !element.hasAttribute("value")) {
      const initial = element.cloneNode();
      initial.value = "";
      return element.value === initial.value;
    }
    return false;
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

  function excluded(field) {
    const description = [field.label, field.name, field.id, field.section, field.autocomplete]
      .join(" ").replace(/[_-]+/g, " ");
    return excludedAnswer.test(description) || (field.kind === "checkbox" &&
      /\b(?:accept|authorize|signature|privacy|terms|subscribe|notifications?|opt in|sms|marketing|confirm|i have read|by checking)\b/i.test(description));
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
      const identity = root.id || root.getAttribute("name") || heading;
      const caption = heading || root.id || root.getAttribute("name") || `Form ${roots.indexOf(root) + 1}`;
      return fields.map(field => ({ field, identity, caption, key: verifiedKey(field) }));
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

  async function captureAnswers({ url, trained, training, pick, picked }) {
    if (pick) {
      const result = await pickField();
      if (result.error) return result;
      // Recheck the same live input on save. Nothing is persisted across navigation.
      globalThis.bidbotPickedField = new WeakRef(result.field);
      picked = true;
    }
    if (page() !== url) return { error: "The application changed. Read its answers again." };
    let roots;
    if (picked) {
      const root = selectedForm(globalThis.bidbotPickedField?.deref());
      if (!root || isUnrelated(root)) return { error: "Choose a visible field in the application form." };
      roots = [root];
    } else {
      roots = applicationRoots(true, trained, training);
      if (!roots.length && training) roots = applicationRoots(false, trained, true);
    }
    if (!roots.length) return { needsSelection: true, step: wizardStep() };
    const answers = [];
    const entries = fieldsAcross(roots);
    const fields = [];
    for (const { field, key, ambiguous, caption } of entries) {
      const element = field.element;
      const blocked = excluded(field);
      const signature = blocked ? null : trainingKey(field);
      const metadata = fieldMetadata(field);

      const raw = blocked ? undefined : current(field);
      const value = typeof raw === "string" ? raw.trim() : raw;
      const reusableValue = key && !blocked && !invalid(field) && !["unsupported", "file"].includes(field.kind) &&
        !(field.kind === "custom" && element.getAttribute("aria-expanded") === "true") &&
        value?.length && value.length <= 4000 && (Array.isArray(value) || !isPlaceholder(value));
      if (training) {
        const previewValue = !blocked && field.kind === "checkbox" && !value ? "Unchecked" : value;
        fields.push({ signature, field: metadata, formLabel: roots.length > 1 ? caption : "",
          value: previewValue?.length ? previewValue : null, saveValue: Boolean(signature && reusableValue), blocked });
      }
      if (!reusableValue) continue;
      if (!key || (ambiguous && !training)) continue;
      answers.push({ key, signature,
        label: field.label || field.name || field.id, formLabel: roots.length > 1 ? caption : "", value, metadata,
        reusable: Boolean(field.label) });
    }
    return { step: wizardStep(), forms: roots.length, fields, answers, picked };
  }

  function notifyChange(element, events = ["input", "change"]) {
    for (const type of events) element.dispatchEvent(new Event(type, { bubbles: true, composed: true }));
  }

  function setNative(element, property, value, events) {
    const prototypes = [HTMLInputElement.prototype, HTMLSelectElement.prototype, HTMLTextAreaElement.prototype];
    const prototype = prototypes.find(candidate => candidate.isPrototypeOf(element));
    Object.getOwnPropertyDescriptor(prototype, property).set.call(element, value);
    notifyChange(element, events);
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
      const wanted = new Set(result.value);
      for (const { node, text } of field.choices) {
        if (node instanceof HTMLOptionElement) node.selected = wanted.has(text);
        else if (Boolean(selected(node)) !== wanted.has(text)) ([...(node.labels || [])].find(visible) || node).click();
      }
      if (element.matches("select")) notifyChange(element);
      return () => field.choices.every(({ node, text }) => node.isConnected && Boolean(selected(node)) === wanted.has(text));
    }
    if (field.kind === "checkbox") {
      if (result.value !== "Checked") return null;
      element.click();
      return () => selected(element);
    }
    if (field.kind === "contenteditable") {
      element.innerText = result.value;
      notifyChange(element);
      return () => current(field) === result.value;
    }
    const choice = field.choices.find(option => option.text === result.value);
    if (field.kind === "toggle") {
      choice.node.click();
      return () => choice.node.getAttribute("aria-pressed") === "true";
    }
    if (field.kind === "select") {
      if (!element.matches("select")) {
        choice.node.click();
        return () => selected(choice.node);
      }
      setNative(element, "selectedIndex", choice.node.index);
      return () => nativeOptions(element).some(({ node, text }) => node.selected && text === choice.text);
    }
    if (field.kind === "radio") {
      const label = [...(choice.node.labels || [])].find(visible);
      (visible(choice.node) ? choice.node : label || choice.node).click();
      return () => selected(choice.node);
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

  function inspect(strict, trained) {
    return { url: page(), step: wizardStep(), hasForm: applicationRoots(strict, trained).length > 0, links: destinations() };
  }

  async function fill({ url, step, profile, overrides, learned = {}, verifiedForm = {}, verifiedSite = {}, trained = {}, resume, strict, uploadToken }) {
    if (page() !== url) return { error: "The page changed. Run autofill again on the application form." };
    if (step?.number !== wizardStep()?.number) return { error: "The application step changed. Run autofill again on this step." };
    let roots = applicationRoots(strict, trained);
    if (!roots.length) return { error: "No supported application form is visible." };
    const applied = new Set();
    const invalidFields = new Map();
    let review = new Map();
    let filled = 0;
    let kept = 0;
    let attachment;
    const uploads = [];
    const drafts = new Map();
    for (let pass = 0; pass < 5; pass++) {
      if (pass) roots = applicationRoots(strict, trained);
      if (page() !== url || step?.number !== wizardStep()?.number || !roots.some(root => root.isConnected)) {
        return { error: "The form changed after some fields may have been filled. Review the page and run autofill again." };
      }
      let changed = false;
      let waitingForOptions = false;
      review = new Map();
      for (const { field, key: confirmedKey, duplicate, ambiguous, caption } of fieldsAcross(roots.filter(root => root.isConnected))) {
        const element = field.element;
        if (page() !== url) return { error: "The page changed during autofill. Review the page before continuing." };
        if (!element.isConnected || !relevant(element)) continue;
        const standard = standardField(field);
        const identifier = field.label || element.name || element.id || field.autocomplete || "";
        if (applied.has(element)) continue;
        if (field.kind === "unsupported" || (!identifier && !standard)) {
          if (field.required) review.set(element, { label: field.label || "Unlabeled required field", reason: "Fill this field directly." });
          continue;
        }
        // A preceding answer may have replaced the options since this pass began.
        if (element.matches("select")) field.choices = nativeOptions(element);
        const existing = current(field);
        const defaulted = existing && implicitDefault(element);
        if (existing && !defaulted) {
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
        const training = !blocked && findTrainedField(trained, field);
        const query = field.kind === "custom" && standard === "city" && profile.city;
        if (field.kind === "custom" && !blocked) {
          field.choices = await customChoices(element, query);
        }
        const options = field.choices.map(choice => choice.text);
        const codes = field.choices.map(({ node }) => node.getAttribute("value") || node.getAttribute("data-option"));
        const key = JSON.stringify([duplicate ? confirmedKey : field.label ? normalize(field.label) : confirmedKey || normalize(identifier),
          normalize(field.help), field.kind, options.map(normalize).sort()]);
        const learnedKey = JSON.stringify([duplicate ? confirmedKey : field.label ? normalize(field.label).replace(/[?*:：\s]+$/g, "") : confirmedKey || normalize(identifier),
          normalize(field.help), normalize(field.section), field.kind, options.map(normalize).sort()]);
        const question = { ...field, options, codes, key };
        const siteExample = verified && verifiedExample(verifiedSite, confirmedKey, field, duplicate);
        const scoped = ambiguous ? undefined : (verified ? formExample?.value ?? formExample : undefined) ?? overrides[key] ??
          (verified && siteExample ? siteExample.value ?? siteExample : undefined) ?? learned[learnedKey];
        const { value: approved, ambiguous: conflicting } = trainedAnswer(training, options, scoped, codes);
        const savedChoices = element.matches("select") && (scoped !== undefined ||
          (training && Object.values(training.types).some(values => values.length)));
        if (defaulted && !conflicting && ((approved === undefined && !savedChoices) || approved === existing)) {
          kept++;
          applied.add(element);
          continue;
        }
        const storedAnswers = approved === undefined ? {} : { [key]: approved };
        const result = blocked ? { reason: "Review and answer this question directly." } :
          conflicting ? { reason: "Multiple saved answers fit this question. Choose the answer for this application." } :
          ["custom", "select", "radio", "toggle", "multi"].includes(field.kind) && !options.length
          ? { reason: approved === undefined ? "Could not read the available choices." :
            "A saved answer matched this question, but Bidbot could not read the dropdown choices." }
          : savedChoices && approved === undefined
          ? { reason: "The saved answer does not match an available option. Review the choices." }
          : resolve(question, profile, storedAnswers);
        if (result.reason) {
          if (element.matches("select") && !blocked && !conflicting && (!options.length || savedChoices)) {
            waitingForOptions = true;
          }
          if (field.kind === "custom") {
            if (query && selectControl(element) && element.value === query) setNative(element, "value", "", ["input"]);
            closeCustom(element);
          }
          if (conflicting || ["textarea", "contenteditable", "custom", "select", "multi"].includes(field.kind) ||
              field.required || /salary|compensation/i.test(field.label) || options.length || !field.label) {
            const signature = !blocked && trainingKey(field);
            const canSave = !ambiguous && Boolean(signature) && !["file", "checkbox"].includes(field.kind) &&
                (!["custom", "select", "radio", "toggle", "multi"].includes(field.kind) || options.length > 0);
            review.set(element, { label: identifier || standard, formLabel: roots.length > 1 ? caption : "", key, confirmedKey, options,
              reason: result.reason,
              needsPreference: Boolean(conflicting || scoped !== undefined),
              canSave, signature, multiple: field.kind === "multi", field: fieldMetadata(field),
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
      if (!changed && !waitingForOptions) break;
      if (pass < 4) await wait(waitingForOptions ? 200 * (pass + 1) : 175);
    }
    if (uploadToken && attachment) {
      pendingUploads.clear();
      pendingUploads.set(uploadToken, uploads);
    }
    return { step, forms: roots.length, filled, kept, attachment, review: [...review.values(), ...invalidFields.values()], drafts: [...drafts.values()] };
  }

  globalThis.bidbotForm = { inspect, fill, checkUpload, captureAnswers, wizardStep };
})();
