# Bidbot

Bidbot is a local Chromium extension that fills an application from your candidate profile and attaches the linked resume. Click Bidbot’s toolbar icon to open Chrome’s side panel alongside the application. The panel shows fill counts, fields needing attention, and draft answers. Use **Open full review** if you want the same report in a separate tab. You review the filled form and submit it yourself.

## Install

1. Open the Extensions page in Chrome or Edge and turn on **Developer mode**.
2. Choose **Load unpacked** and select the `extension` folder in this workspace.
3. Open Bidbot from the browser toolbar and select **Settings**. Save your candidate profile and a default resume. You can also save a posting URL with a tailored resume, which takes precedence on that job. If a posting uses an Apply button or redirects, add the final application form URL as well.
4. Open the saved posting and press **Alt+Shift+J**, or open Bidbot and select **Fill application**. The browser's extension shortcuts page lets you change the key combination.
5. Review the filled fields, attachment, and any experience drafts. The toolbar badge shows how many fields need a check. Open Bidbot to see the questions and, where available, save an answer for that specific job and form. Run autofill again to use saved answers.

When the application is hosted on a different site, open Bidbot and select **Allow access and fill**. The browser will ask for permission for that site. Subsequent runs can use the granted permission. You can revoke it from the browser's extension settings.

## How matching works

Bidbot uses the visible question, help text, and choice labels to interpret a field. It recognizes common profile fields and salary questions in English. It checks for conditional fields revealed by its changes.

Supported controls include text, email, telephone, URL, search, number, range, color, date and time inputs, textareas, editable text regions, datalist inputs, single and multiple selects, radio buttons, checkboxes, and resume file inputs. Bidbot also recognizes common ARIA comboboxes, listboxes, radio groups, switches and grouped toggle buttons. Custom widgets need accessible labels and controls that respond to the browser events Bidbot sends.

For a single select, Bidbot skips prompts such as “-- Select One --”, checks the visible labels and can match a unique option value. It retries briefly when options load late. A saved answer can replace the browser's implicit first option. Bidbot preserves explicit preselection and existing user edits. For multiple selects, all saved choices must match. Disabled choices are skipped. A missing or ambiguous choice goes to review.

Hidden data, passwords, one-time codes, and action buttons are excluded. Leave consent and certification decisions to the applicant. For an ordinary standalone checkbox, **Collect HTML** can remember a checked answer. An untouched, unchecked box supplies no answer.

Bidbot scans controls in the page and in open shadow roots. If a page contains several application forms, **Fill application** handles all recognized forms in one pass. Fill the fields you want Bidbot to remember, then select **Collect HTML**. Check the field details and current values in the preview, then select **Add to database**. Use **Select a form field** if Bidbot needs help finding the application.

Bidbot looks up the visible question first, ignoring capitalization, extra whitespace and trailing question or required markers. An unlabeled field uses its HTML name or ID. A matching HTML name can also identify a short, related caption. Bidbot checks saved values for the current control type first. If none fit, it tries other single-value types under that question. It matches the actual option label before selecting a radio button or dropdown option. For example, a saved “Male” can select “Man” on a gender question. If different answers still fit, Bidbot asks for review. A verified preference for this application or site takes priority when it fits.

The side panel follows the active tab in its Chrome window. Use **Refresh** after opening an application dialog, including JobDiva’s **My Application** dialog, to scan the page without entering any values. If Chrome asks for access, select **Request access to this site** in Bidbot and approve the request in Chrome’s toolbar. Chrome keeps the grant for future tabs on that site. You can also click Bidbot’s toolbar icon to grant temporary access to the current tab.

For a multi-page application, fill the current page and select **Collect HTML → Add to database**, then click **Continue** and repeat. Use **Review filled answers → Verify** for answers you want to keep specific to that application step. This review omits identical previously verified or trained answers. Bidbot detects the fields on each page as you use it. A manually selected field only identifies the form for the current review and save.

To use a project file for **Collect HTML** training, open **Settings → Training database → Link training JSON** and save `bidbot-training.json` in the project root. Bidbot copies existing browser training into the linked file on first setup, then reads and writes the file directly. On another browser profile, select the existing file to load those answers. If Chrome revokes file access, use **Restore file access** in Settings.

Version 3 groups saved answers by question, then by control type. Each array holds distinct answers for that type. An empty array marks a recognized field with no answer. Native dropdowns use `select-one`. Bidbot reads previous `select` entries and combines them under `select-one` on the next save. A multiple select or checkbox group uses a nested array so selections stay together. Bidbot reads version 1 and 2 databases and converts them on the next save.

```json
{
  "version": 3,
  "questions": {
    "what is your gender": {
      "radio": ["Male", "Man"],
      "text": ["Male"]
    },
    "preferred schedule": {
      "select-one": ["Late"]
    },
    "office locations": {
      "select-multiple": [["Seattle", "London"]]
    }
  }
}
```

Use **Settings → Training database → Update the database manually** to find a question, edit its saved answers, and select **Save database**. For answers with multiple choices, enter one choice per line. Edits go to the linked JSON file or Bidbot’s local training store if no file is linked.

**Save answer** under **Fields to review** writes directly to the same training database. Select **Fill application** again to apply the saved answer to the current form.

The Workable form handling also recognizes headline, professional summary, and the resume upload widget. The Ashby handler recognizes Yes/No buttons, radio groups, and checkbox groups. Supply your own answers for questions like travel, relocation, and work authorization. In **Fields to review**, use **Save answer** to remember a single answer. To capture answers entered directly on the page, select **Review filled answers**. You can opt in to reusing matching questions across the same ATS site. An approved answer replays without a new review as long as the field still matches and the choice is available.

Bidbot currently uses profile matching, saved training answers, and verified form answers for autofill. The on-device and OpenAI suggestion controls are disabled.

## Downloads and cleanup

Use **Link profile resume in Downloads** under **Default resume** to set the file used for jobs without a tailored resume. The attachment is named from your profile, for example `Brandon Wright.pdf`. With cleanup access, Bidbot removes the linked source only after upload confirmation and keeps a recovery copy such as `Brandon Wright(old).pdf` in **Archived resumes**.

- Edit the saved job and select **Link a Downloads file**, or choose a writable resume folder and enter the exact filename. Save the job after linking. If Chromium restricts access to the Downloads root, choose a dedicated resume subfolder inside Downloads for future files.
- Bidbot reads the linked file when you run the hotkey. It only clears the source after it detects a filename-specific upload success message or you select **Upload confirmed · clear Downloads** in the Bidbot popup. The latter is for cases where you have already checked that the ATS accepted the attachment. The extension checks the source contents and stores a recovery copy under **Archived resumes** before removing it. If the browser doesn't support removal for an individual file, choose a writable resume folder for automatic cleanup.
- A browser permission prompt may appear when linking a file or giving the extension write access. If access expires, open Settings and select **Allow cleanup access** after linking or selecting the source.

Salary preferences are stored as annual base pay in USD. A salary dropdown is filled only when the saved amount fits a unique, compatible choice. An unrelated dropdown with the same number stays in review. You can enable the USD-per-year assumption in Settings for salary fields that omit their units. Experience drafts assemble the verified facts you entered for the requested topic.

This version uses shared form detection and controls. Coverage across live ATS sites has yet to be verified. A site may require you to expose the form, continue to the next step, resolve a sign-in prompt, or attach the file through a proprietary upload control. Run autofill again when the next section is visible. If that step changes the page URL, save its URL in Settings first. For forms in frames, you can also save the direct form URL if the form opens on its own.

The profile, job mappings, and resumes are stored in your local browser profile. The default resume can be used on a recognized application form even if the job is unsaved. Bidbot uses no external drafting service. An application site can process fields and attachments as soon as they are entered, depending on the site's behavior.

## Project structure

```text
extension/              Load this folder in Chrome or Edge
  manifest.json         Permissions and extension entry points
  background.js         Coordinates browser tabs, autofill, and saves
  popup.html            Side panel and full review
  options.html          Settings
  ui/                   Review and settings code and styles
  autofill/             Form detection, answer matching, and field updates
  storage/              Jobs, resumes, training, and verified answers
  shared/               Application URL handling
  ai/                   Disabled suggestion providers
tests/                  Unit tests, Chromium integration tests, and form fixtures
```

The linked `bidbot-training.json` and optional `extension/local-profile.json` are local data files. Git ignores both.

## Tests

```text
npm ci
npx playwright-core install chromium
npm test
```

The tests exercise question matching, URL matching, and the fill workflow in Chromium against local fixtures with native and custom controls. The browser test uses the toolbar button entry point and checks that the shortcut is registered.
