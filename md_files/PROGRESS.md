# ForceClaw Steps progress

What's done, what's left, and known gaps. Milestones and the product direction are defined in [CLAUDE.md](CLAUDE.md).
Dev org: `regress-dev` (Developer Edition, "Agentforce Studio" console app).

**2026-12-03: direction changed to a Chrome extension, "ForceClaw Steps"**, covering regression tests, deployment tasks and sandbox refresh tasks. The CLI is now a nice-to-have. See CLAUDE.md "Direction".

| Milestone                                           | Status      | Commit    |
| --------------------------------------------------- | ----------- | --------- |
| E1 - Extension spike (session API call + CDP drive) | Done        | `ff66715` |
| E2 - Browser-safe engine, driver interfaces         | Not started |           |
| E3 - Run from extension, GitHub repo, `kind: task`  | Not started |           |
| E4 - Create from a description in the extension     | Not started |           |
| E5 - Record in the extension                        | Not started |           |

CLI milestones:

| Milestone                                          | Status                            | Commit    |
| -------------------------------------------------- | --------------------------------- | --------- |
| M1 - `sf regress run`: API steps, asserts, cleanup | Done                              | `7887e0c` |
| M2 - Browser steps, `sf regress record`, JUnit     | Done                              | `b94eb46` |
| M3 - `sf regress create` / `convert` (AI)          | Built, 2 live checks left, paused | `dcd58d2` |
| M4 - `sf regress generate` from org metadata       | Paused                            |           |
| M5 - Self-healing failed steps                     | Paused                            |           |

## Next session - pick up here

1. E2: make the shared engine browser-safe (no Node/Playwright imports), browser-driver interface (Playwright for the CLI, the extension's content-script/debugger drivers), script source interface (files / GitHub). Dev loop: `yarn build:extension`, reopen the side panel (reload the extension in `chrome://extensions` only when `manifest.json` changes).
2. Then E3 (run scripts from a GitHub repo in the extension, `kind: task`)

Paused CLI work, for later: try `assert.record` live (the "Contact Set Default LastName" flow should make a `LastName` check fail), teach `create` / `convert` to write `assert.record`, M3's two live checks (`create` question answering in a real terminal, a real Word test plan through `convert`).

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
