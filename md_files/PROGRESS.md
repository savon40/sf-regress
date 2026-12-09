# ForceClaw Steps progress

What's done, what's left, and known gaps. Milestones and the product direction are defined in [CLAUDE.md](CLAUDE.md).
Dev org: `regress-dev` (Developer Edition, "Agentforce Studio" console app).

**2026-12-03: direction changed to a Chrome extension, "ForceClaw Steps"**, covering regression tests, deployment tasks and sandbox refresh tasks. The CLI is now a nice-to-have. See CLAUDE.md "Direction".

| Milestone                                           | Status | Commit    |
| --------------------------------------------------- | ------ | --------- |
| E1 - Extension spike (session API call + CDP drive) | Done   | `ff66715` |
| E2 - Browser-safe engine, driver interfaces         | Done   | `c1c0ac9` |
| E3 - Run from extension, GitHub repo, `kind: task`  | Done   | `47abd03` |
| E4 - Create from a description in the extension     | Built  | `23ed228` |
| E5 - Record in the extension                        | Built  | `b338e0f` |

CLI milestones:

| Milestone                                          | Status                            | Commit    |
| -------------------------------------------------- | --------------------------------- | --------- |
| M1 - `sf regress run`: API steps, asserts, cleanup | Done                              | `7887e0c` |
| M2 - Browser steps, `sf regress record`, JUnit     | Done                              | `b94eb46` |
| M3 - `sf regress create` / `convert` (AI)          | Built, 2 live checks left, paused | `dcd58d2` |
| M4 - `sf regress generate` from org metadata       | Paused                            |           |
| M5 - Self-healing failed steps                     | Paused                            |           |

## Next session - pick up here

State on 2026-12-07 (last commit `43ddb9a`): E4, E5, rename/move and folders are built and committed. The user tried folders and said "everything is working good", but the recording and AI cases haven't been ticked off one by one. Test cases live in the Claude Sheet "ForceClaw Steps test cases": https://claude.ai/artifact/RmwELhhdxctS46MDonGg47 (sheet "Test cases"; REC-, EDIT-, FOLD- rows etc.) - go through it and mark results before submitting to the store.

1. **Chrome Web Store: 0.1.0 published (public) 2026-12-09**: https://chromewebstore.google.com/detail/jidmkcllmghnjppjiaolncicgmjfibdk (ID `jidmkcllmghnjppjiaolncicgmjfibdk`), from the info@forceclaw.ai developer account (publisher "ForceClaw", non-trader). Store images in `extension/store-assets/`. The /steps page buttons now link to it. Background (step by step in `md_files/CHROME_WEB_STORE.md`): Code side done: icons (from `website/widerIcon.png`), no `debugger` permission, Anthropic as an optional permission asked on first AI use (`extension/src/ai-access.ts`), `yarn package:extension` -> `extension/release/forceclaw-steps-0.1.0.zip`, SECURITY.md. Left, all on the user's side:
   - publish `website/steps/privacy/index.html` at https://forceclaw.ai/steps/privacy (deploying on Cloudflare 2026-12-08) and `website/steps/index.html` at https://forceclaw.ai/steps (the store needs the privacy URL)
   - contact address is info@forceclaw.ai (privacy policy, /steps footer, SECURITY.md)
   - Chrome Web Store developer account ($5), 1-5 screenshots at 1280x800, check the name "ForceClaw Steps" is acceptable, submit as Unlisted
   - [x] the /steps page "Add to Chrome" buttons (`#get-it`, `#get-it-bottom`) link to the store listing
2. Live checks still worth doing (reload the extension; Chrome will ask to allow api.anthropic.com on first AI use - check that prompt appears):
   - E5: record a regression test on a Lightning record page and a Setup task (see the E5 section)
   - E4: "+ New" in each tab, answer the AI's questions, ask for a change, save; "Change it" on an existing script
   - E3 leftover: a real `setting.set` task run twice on `regress-dev` ("created/updated" then "unchanged")
3. Ideas offered, not started: "Run all in this folder" (e.g. a release suite); use the icon as the favicon on the forceclaw.ai pages; a placeholder file so empty folders can be created; rename/delete a whole folder.

Paused CLI work, for later: try `assert.record` live (the "Contact Set Default LastName" flow should make a `LastName` check fail), teach `create` / `convert` to write `assert.record`, M3's two live checks (`create` question answering in a real terminal, a real Word test plan through `convert`).

## Script list, rename and folders (built, `b338e0f`)

- [x] Rename a script while changing it: Name / Folder / File name at the top of "Change it", "Save name and folder" works without the AI; the YAML editor can rename too. A rename or move is two commits (write the new path, delete the old) - `writeScript` in `extension/src/sidepanel.ts`; `withName` (`extension/src/script-name.ts`) changes `name:` keeping comments
- [x] Folders: subfolders of `tests/`, `tasks/deploy/`, `tasks/refresh/` show as collapsible folders with counts (`extension/src/folders.ts`); every save screen (describe, record, edit YAML) has a Folder box with suggestions; typing a new name creates the folder. Git has no empty folders, so a folder disappears when its last script leaves
- [x] Recorder never reads password fields (`secret: true`, empty value, a note to use a secret)

## E5 - record in the extension (built, live checks left)

- [x] In-page recorder: a `record` op of the in-page driver (`src/engine/page-script/page.ts`), so recorded targets use the driver's own naming (field labels, button names, `in:` dialogs); each target is checked to find the clicked element again, otherwise flagged "review". Captures clicks, typed values (when the field is left), native picklists, Enter, and checks ("Add a check", then click a field value or text - the click doesn't reach the page). Events go to the side panel with `chrome.runtime.sendMessage`
- [x] Converter `src/engine/record/from-page.ts`: focus clicks dropped, last typed value wins, picklist (click field + option) and lookup (type + pick) become `browser.select`; then the CLI recorder's post-processing (params with `$run.id`, App Launcher shortcut, created records -> `captureRecord` / `api.track`). Tasks: no `$run.id`, no cleanup tracking, a note for each record created
- [x] Side panel "● Record" per tab: live plain-English steps, Add a check, Undo last step, Stop; then name it and "Save as recorded" or "Tidy it up with AI" (opens the E4 conversation with the recording, pages visited and records created - for tasks it asks for API steps instead of the clicks). Re-injected after page loads and into Setup iframes (`webNavigation.onCompleted`). Refused in production (`extension/src/record.ts`)
- [x] Tests: converter unit tests; record -> convert -> replay round trip in a real browser page with the in-page driver (field, picklist, checkbox, button, check, dialog, ambiguous button flagged)
- [ ] Live check: record a regression test on a Lightning record page (New Account, picklist, lookup, Save, check a field), save and run it; record a Setup task (custom setting value in the classic iframe), tidy it up with AI
- Known gaps: Lightning picklist/lookup recording only unit-tested; drag-and-drop, file uploads and rich text aren't recorded; a closed side panel ends the recording

## E4 - create from a description (in progress)

The goal: people don't write YAML. They describe the steps (or later record them, E5) and review plain-English steps.

- [x] "+ New" opens a conversation: describe the steps or paste them from a doc; the AI reads the org's metadata (now including custom settings and setup objects like RecordType, Profile, PermissionSet), asks questions (one answer box each), drafts, tries it on the org and fixes failures (`extension/src/create.ts`)
- [x] Prompt knows tasks: `kind: task`, `setting.set` / `permissionset.assign` / `api.upsert`, `assert.record` lookups instead of hard-coded ids, API steps instead of the clicks people write down, no `$run.id`, no secrets (`src/engine/author/prompt.ts`)
- [x] Tests are tried automatically (cleanup makes it safe); a task's trial run asks first ("Run it now" / "Not now") and goes into History
- [x] Draft shown as plain-English steps (`src/engine/describe.ts`), notes to check, the trial result; ask for changes in the same conversation; save names the file from the script name
- [x] "Change it" on a saved script: describe the change, the AI rewrites the script, save commits it over the old one. "Edit YAML" stays for small fixes
- [x] Plain-English steps also in the selected script and the production plan
- [x] Anthropic key: a one-time card at the top of the main view until a key is saved (also on the Settings screen); kept in this browser, sent only to Anthropic. Refused in production orgs
- [x] The AI knows the product: "About ForceClaw Steps" in the system prompt (what it is, the three kinds of script, users are mostly admins, no AI at run time)
- [x] Team notes: `FORCECLAW.md` in the scripts repo (conventions, users, environments, always/never) is sent at the start of every conversation. New repos get a template; existing repos get an "Add it" offer in the conversation that commits the template and opens it on GitHub
- [ ] Live check (see "Next session")
- Notes: bundle is now ~2 MB (Anthropic SDK); a closed side panel loses the conversation

## E3 - run saved scripts from GitHub (done)

Repo layout: `tests/` (regression tests), `tasks/deploy/` (deployment tasks), `tasks/refresh/` (sandbox refresh tasks); other YAML shows as "Other scripts".

- [x] Setup screen in the side panel when no repo is connected: 1) open GitHub's new-repo page (private, named `forceclaw-steps`), 2) open a pre-filled fine-grained token form (GitHub template URL: name, description, 90-day expiry, `contents=write`, owner), 3) paste repo + token, Connect. Checks access and write permission, warns on public repos (`extension/src/github.ts`, `settings.ts`)
- [x] Empty repo gets starter files: README (layout, setup per person, safety), `tests/example-new-account.yaml`, READMEs in `tasks/deploy/` and `tasks/refresh/` (`extension/src/repo-setup.ts`). The README is the onboarding doc that stays with the scripts
- [x] Main view lists the repo's scripts grouped by folder; select one to see its name/description/YAML and run it on the current org. Settings (change repo/token, disconnect), Refresh. Pasting a script still works ("Paste a script instead")
- [x] Live check 2026-12-04: created private repo `savon40/forceclaw-steps` + fine-grained token through the setup screen (pre-filled form worked), Connect added the starter files, ran `tests/example-new-account.yaml` from the list against `regress-dev` - passed
- [x] `kind: task` (loader + runner: no cleanup), idempotent steps `api.upsert`, `setting.set` (org default / profile / user / list setting by name), `permissionset.assign` (`src/engine/steps/upsert.ts`, 13 unit tests)
- [x] Side panel tabs: Regression / Deployment / Refresh / History; per tab "+ New" (from a template), select a script -> Run / Edit / Delete. Editor validates before saving; each save/delete is one commit; GitHub refuses a save if the file changed since it was opened (shown as "changed on GitHub since you opened it"). "Run without saving" from the editor
- [x] Run history in the browser (last 200 runs, with org, production flag, user, every log line), History tab, download as JSON
- [x] Production: tasks show the plan (one line per step) and need the org name typed to run; tests are refused in production unless they set `allowProduction: true`
- [ ] Live check: tabs, new/edit/delete round trip with GitHub, a real task (e.g. the IMDRF setting example on a dev-org custom setting), rerun shows "unchanged"
- [ ] Production confirmation not tried live yet (needs a production org)
- Later: onboarding also in the Chrome Web Store listing / a docs page; GitHub App sign-in instead of a pasted token; secrets manager

## E2 - browser-safe engine (done)

- [x] `BrowserPage` interface (`src/engine/types.ts`); browser steps rewritten on it (`src/engine/steps/browser.ts`); target definitions split out (`steps/target.ts`)
- [x] Playwright moved out of the engine: `src/browser/playwright-page.ts` + `src/browser/locate.ts` (same logic as before)
- [x] Node code moved to `src/node/` (test files, `@salesforce/core` connection, .docx drafts); runner uses no Node APIs (screenshots via the driver, `Math.random` run ids); `isDeepStrictEqual` replaced
- [x] ESLint `no-restricted-imports` on `src/engine/**` (Node, Playwright, `@salesforce/*`, oclif, mammoth)
- [x] In-page driver `src/engine/page-script/` - roles/names, field labels (`*`, aria-labelledby, `<label for>`), `in:` dialogs and console tab panels, record page read-only values, picklists, lookups (typed key by key), native selects, CSS selectors (Playwright-only selectors refused), Enter submits forms, all frames
- [x] Shared browser-step test suite runs against both drivers (22 tests each), plus in-page-only tests (iframes, tab hints, Enter, selectors)
- [x] Extension runs real scripts: paste YAML in the side panel, runs with the engine on the current tab (REST `OrgClient` + in-page driver); production refused for now; the script is kept in extension storage
- [x] Live check against `regress-dev` 2026-12-04: example script (goto, fill, click Save, captureRecord, assert.record, cleanup) passed in 8.2s in a console app with Salesforce Inspector enabled
- [ ] Live: picklists, lookups and record-page value checks in the extension (only unit-tested so far) - try an existing test with `browser.select` / `expectValue`
- Follow-ups: no screenshots on failure in the extension (no file system - could show the failure in the panel or capture to a data URL); bundle is ~1 MB unminified (zod + yaml), fine for a local extension; `browser.press` uses simulated key events (only Enter in a form gets its default action)

## E1 - spike (done)

- [x] Side panel detects the org from the active tab, finds the API session (`sid` cookie on `*.my.salesforce.com`), runs SOQL (Organization: name, sandbox or production) - verified live 2026-12-04
- [x] Create an Account through the Lightning UI via `chrome.debugger` (navigate to new-record form, fill Account Name, click Save, read the Id from the URL), verify it with SOQL, delete it via the API - verified live 2026-12-04, inside a console app (Agentforce Studio)
- [x] Content-script driver (`extension/src/content-driver.ts`, shared in-page code in `extension/src/page.ts`): same create/verify/delete spike passed with Salesforce Inspector enabled - verified live 2026-12-04. Lightning accepted simulated input (native value setter + input/change events, pointer/mouse/click events)
- [x] Setup page: found the New button inside Setup > Custom Settings' classic iframe (`/setup/ui/listCustomSettings.apexp`) - verified live 2026-12-04

Findings:

- **`chrome.debugger` can't attach while another extension has an iframe in the page** ("Cannot access a chrome-extension:// URL of different extension"). Salesforce Inspector / Organizer-style extensions do this, and most admins have one, so the debugger can't be the default driver. It worked once those were turned off. Solved: the content-script driver is the default; the debugger driver stays as a fallback for components that need trusted input.
- Changing `manifest.json` (e.g. permissions) needs the extension reloaded in `chrome://extensions` - once it didn't take and a remove + Load unpacked was needed. Code-only changes just need the side panel reopened.
- Lightning's synthetic shadow DOM throws on `ShadowRoot.getElementById` - match ids by hand when walking the DOM (`extension/src/cdp.ts`).

Housekeeping: CI (`.github/workflows/ci.yml`) builds and runs unit tests on every push. 5 Dependabot PRs opened before CI was replaced still carry the old failing `test.yml` - comment `@dependabot rebase` on each or close them. The `gh` CLI isn't installed locally.

## Expected values (`assert.record`) - in progress

Lets a test say "this record exists and these fields are populated / blank / equal to X" in one step.

- [x] `assert.record` step: `id` or `where`, `count`, `populated`, `blank`, `values`, `as`; field labels resolved to API names, typo suggestions, parent paths (`Account.Name`), all mismatches reported together (`src/engine/steps/assert-record.ts`)
- [ ] Try it live against `regress-dev`
- [ ] Teach `create` / `convert` to write `assert.record` for "check these fields" (prompt in `src/engine/author/prompt.ts` doesn't list it yet)
- [ ] After `record`: ask which fields to check on each record created while recording (pre-tick typed/picked values), plus optional plain-English extra checks

## M1 - done

- [x] YAML loader with validation and line numbers in errors
- [x] Variables: `$name.path`, `.0` indexes, `$$`, relative dates (`+30d`), params, `$run.id` / `$run.date` / `$run.startedAt` / `$run.userId`
- [x] Steps: `api.create`, `api.update`, `api.delete`, `api.query`, `api.track`
- [x] Asserts: `assert.equals`, `assert.notEquals`, `assert.contains`, `assert.exists`
- [x] Cleanup in reverse order, even on failure
- [x] Production orgs refused unless `--allow-production` / `allowProduction: true`
- [x] `--test`, `--suite` (by tag), `--tests-dir`, `--json`
- [x] Verified end to end against `regress-dev`

## M2 - done

- [x] Frontdoor login reusing the CLI session; token redacted from errors
- [x] Browser steps: `goto`, `click`, `fill`, `select` (picklists + lookups), `press`, `expectVisible`, `expectHidden`, `expectValue`, `expectText`, `captureRecord`
- [x] Lightning handling: hidden cached DOM, shadow DOM, console-app tabs, `*` required labels, fields on unselected tabs (hinted in errors)
- [x] Screenshots on failed steps (`regress-results/`), `--headed`, `--junit`
- [x] `--slow-mo <ms>` on `run` to watch browser steps at a readable pace (implies `--headed`)
- [x] Headed runs show a failed step's error as a red banner in the browser and pause until Enter (or the window closes); never pauses for `--json` or non-interactive runs
- [x] `sf regress record`: Playwright recorder + post-processing
  - [x] Brittle selectors repaired from injected click events
  - [x] Picklist/lookup clicks collapsed into `browser.select`
  - [x] Typed values become params (`$run.id` suffix for names)
  - [x] Created records detected, tracked and cleaned up
  - [x] App Launcher picks become a direct `browser.goto`
  - [x] Records from the session deleted after recording; test replayed once to verify
- [x] Verified end to end, including a hand-recorded test by the user (update Account Site)

## Known gaps and follow-ups

- [ ] Recorded dates (`12/31/2026`) stay fixed; should become relative (`+30d`)
- [ ] Recorder toolbar assertions (visible / text / value) are only covered by unit tests, not a live recording
- [ ] Recorded clicks on existing records (e.g. "United Oil & Gas Corp.") depend on that org's data; could suggest creating the record in the test instead
- [ ] Contact quick action didn't save during a scripted recording (likely a duplicate/validation rule) - not investigated
- [ ] Recorder uses Playwright's private `_showRecorder`; Playwright is pinned to 1.64.1 and upgrades need a re-check
- [ ] Optional AI pass to suggest extra assertions after recording (CLAUDE.md, Recording section)
- [ ] `sf regress import` for Playwright / UI Script Recorder files (later)
- [ ] `create` / `convert`: interactive question answering only covered by unit tests - try it in a real terminal
- [ ] `create`: AI can request more objects, but objects named by a synonym ("deal") rely on the AI asking
- [ ] AI authoring can't see org automation: the dev org's "Contact Set Default LastName" flow overwrites new contacts' last names, so a related-list check failed and the AI guessed at the cause. Add active record-triggered flows/triggers per object to the org context, and send visible page text with browser failures
- [ ] `convert`: only tried live with Markdown; .docx is unit-tested with a small generated file - try a real Word test plan (tables, numbered lists)
- [ ] `convert`: documents that say "run as <user/profile>" can't be honoured - the test format has no run-as; the AI notes it for review
- [ ] Publishing: the plugin template's release/npm-publish workflows were removed (they need Salesforce's bot token). Add a release + npm publish workflow with our own npm account when ready
- [ ] Default model is `claude-opus-5-5` (~6 cents per simple test); `--model claude-sonnet-5-5` is about half the price - compare quality on a few tests

## M3 - built, live checks left

Needs the user's own Anthropic API key.

- [x] API key: `--api-key` flag, then `ANTHROPIC_API_KEY` env var, then `.env` in the project folder (warns if `.env` isn't gitignored); never stored or logged (`src/cli/api-key.ts`)
- [x] `sf regress create "<plain English>"` - verified live: API test, browser test, and an ambiguous request that returned questions
- [x] `sf regress convert` for `tests/drafts/` (.docx via `mammoth`, .md, .txt; one or many tests per file). The AI splits each document into self-contained test descriptions, then each goes through the `create` pipeline. Verified live: a 2-test Markdown draft (one passed, one flagged for review - see follow-ups)
- [x] Org metadata context for the AI: fields (required, read-only, picklist values, lookups), record types, buttons, quick actions, approval processes; objects picked from the text by name/label (`src/engine/author/org-context.ts`). ~4.5k tokens for 4 standard objects
- [x] Verification run against the org; failed steps sent back to the AI (up to 3 fixes); `org_mismatch` when the org doesn't behave as described (never weakens assertions)
- [x] Ambiguities asked as questions, never guessed (asked in the terminal, or printed with `--no-prompt` / `--json`)
- [x] Save to `tests/`, move sources to `tests/drafts/converted/` (only when every test in the document was saved; tests that already exist are skipped, so a rerun picks up where it left off)
