# ForceClaw Steps (repo: sf-regress)

Saved, repeatable Salesforce org steps - regression tests, manual deployment steps, and sandbox refresh steps - written once, stored as YAML in the user's GitHub repo, and run against any org.

## Direction (decided 2026-12-03)

- **Chrome extension first.** The product is the **ForceClaw Steps** Chrome extension. The `sf regress` CLI (below) was built first and stays as a nice-to-have; it is fine if the product ends up 100% Chrome. No CI/pipeline runs for now - runs are kicked off manually.
- **Users:** admins (regression tests, sandbox refresh steps) and DevOps (deployment steps, sandbox refresh steps). Both create and run scripts from Chrome.
- **Three kinds of script, one format:** regression tests, deployment tasks (e.g. set custom setting values, assign a permission set - done in QA, replayed in UAT and Prod), and sandbox refresh tasks (custom settings, named credentials, external client apps, ...).
- **Extension shape:** side panel next to the logged-in org tab. Connect a GitHub repo that holds the scripts; list, run, create (describe in plain English or record) and commit scripts from the panel.
- **Authoring vs running.** Scripts are authored (AI or recording) in a sandbox, with the AI asking the user whenever it is unsure or stuck. **Production is run-only:** never author, record or let the AI improvise in prod - only run existing saved scripts, after showing a plan and a typed confirmation naming the org. No AI at run time anywhere.
- **The AI's context:** a fixed system prompt (`src/engine/author/prompt.ts`: the product, the format, task rules) plus the team's own `FORCECLAW.md` in their scripts repo (their org's conventions, users, environments), read at the start of each conversation.
- **Prefer API steps over browser steps.** Human instructions are written as clicks ("Setup > Object Manager > ... copy the ID from the URL"); the AI should turn them into SOQL/API steps wherever an API exists, and use the browser only when there is none (e.g. Email Deliverability).
- **Secrets:** the extension uses the Salesforce session of the open tab (no Salesforce credentials stored). GitHub token and Anthropic key (authoring only) live in extension storage for now; a secrets manager may come later. Secret values inside tasks (client secrets, passwords) are never saved in git - prompted at run time.

### Tasks (`kind: task`) vs tests

- No cleanup - the point is to leave changes behind
- Idempotent steps ("set to X" / upsert) so reruns and half-failed runs are safe; verify after each change
- Plan shown before running; production allowed but needs typed confirmation; run log of what changed
- Per-environment values (e.g. `params/uat.yaml`), `secrets:` prompted at run time

### Extension architecture

- Manifest V3, TypeScript, bundled with esbuild, in `extension/` (`yarn build:extension` -> `extension/dist`, loaded unpacked). It imports the engine straight from `src/engine/`.
- API: `extension/src/org.ts` - an `OrgClient` backed by `fetch` + the org tab's `sid` cookie from the `*.my.salesforce.com` domain (the Salesforce Inspector approach)
- Browser steps: the engine's in-page driver (`src/engine/page-script/`) run in the user's own tab with `chrome.scripting.executeScript` in every frame (`extension/src/tab-transport.ts`). Simulated DOM events; works with other extensions installed and reaches classic Setup iframes.
- `chrome.debugger` was tried in the E1 spike: real (trusted) input, but it can't attach while another extension (Salesforce Inspector etc.) has an iframe in the page, and shows a "debugging" bar. Possible later fallback for components that ignore simulated input (spike code in git history, commit `ff66715`).
- Recording (E5): our own recorder, part of the in-page driver (`pageRun`'s `record` op), so a recorded target is named exactly the way the driver finds it on replay; `src/engine/record/from-page.ts` turns its events into steps and reuses the CLI recorder's post-processing. "Tidy it up with AI" hands a recording to the E4 conversation

### Extension extras (2026-12-07)

- Scripts can sit in subfolders of each tab's folder (e.g. `tests/Account Tests/`); the list shows them as folders. Renames and moves are a write to the new path plus a delete of the old one
- Published on the Chrome Web Store (public, 2026-12-09): https://chromewebstore.google.com/detail/jidmkcllmghnjppjiaolncicgmjfibdk
- Store release: `yarn package:extension` (minified, no source maps) -> `extension/release/forceclaw-steps-<version>.zip`; bump `version` in `extension/static/manifest.json` for every upload. Guide: `md_files/CHROME_WEB_STORE.md`
- `api.anthropic.com` is an optional host permission, requested on first AI use (`extension/src/ai-access.ts`). Adding any new required permission disables the extension for existing users until they accept - prefer optional permissions
- Website pages for forceclaw.ai live in `website/` (`steps/` -> /steps, `steps/privacy/` -> /steps/privacy, self-contained HTML; contact info@forceclaw.ai). Keep the privacy policy in step with what the extension sends where
- Test cases are tracked in a Claude Sheet: https://claude.ai/artifact/RmwELhhdxctS46MDonGg47

## The CLI (built first)

Regression testing as a Salesforce CLI (`sf`) plugin. Everything below describes the CLI and the engine it shares with the extension.

## What it does

- Tests are YAML files that live in the user's repo next to their metadata
- `sf regress run` replays tests deterministically - no AI at run time
- AI is only used to _author_ tests (later milestones), using the user's own Anthropic key
- Tests mix API steps (fast, used for business logic) and browser steps (Playwright, used for UI checks)

## Commands (target)

- `sf regress run [--suite <name>] [--test <file>] --target-org <alias>`
- `sf regress record <name> --target-org <alias>` - record yourself clicking through a test, save it as YAML (M2) - this is the primary way most users will create tests
- `sf regress create "<plain English test>" --target-org <alias>` (M3)
- `sf regress convert [--file <doc>] --target-org <alias>` - turn documents in `tests/drafts/` (Word, Markdown, plain text) into YAML tests (M3)
- `sf regress generate --target-org <alias>` - propose tests from org metadata (M4)
- `sf regress import <file>` - Word/Markdown/Jira/Copado to YAML (later)

## Tech

- TypeScript, oclif via the sf plugin template (`sf dev generate plugin`)
- Org auth: reuse `sf` CLI auth via `@salesforce/core` (`Org`, `Connection`). Never store credentials.
- API steps: `@salesforce/core` Connection (REST, Tooling, SOQL)
- Browser steps: Playwright (Chromium). Log in via `/secur/frontdoor.jsp?sid=<accessToken>` using the existing session.
- YAML parsing + validation: `yaml` + `zod`
- AI authoring (M3): `@anthropic-ai/sdk`, structured output, default model `claude-opus-5-5` (`--model` to change). Key from `--api-key`, `ANTHROPIC_API_KEY`, or a gitignored `.env` - never stored or logged. The repo's own `.env` holds the developer's key and must never be committed
- `.docx` reading: `mammoth`
- Package manager: yarn (not npm - npm rewrites `yarn.lock`). CI: `.github/workflows/ci.yml` (build + lint + unit tests)

## Architecture

- `src/engine/` - runner, step types, assertions, variables, cleanup. Runs in the CLI **and the Chrome extension**: no Node, Playwright, oclif or `@salesforce/*` imports (an ESLint rule enforces it). It talks to Salesforce through `OrgClient` and to the browser through `BrowserPage` (both in `src/engine/types.ts`).
- `src/engine/steps/target.ts` - how browser-step targets are written and validated; `src/engine/steps/browser.ts` - browser steps (waiting, errors, value checks) on top of `BrowserPage`
- `src/engine/page-script/` - the in-page driver: `page.ts` (`pageRun`, self-contained code injected into the page - no imports or outside references) and `script-page.ts` (`ScriptPage`, a `BrowserPage` over a transport that runs `pageRun` in each frame)
- `src/node/` - Node-only adapters for the CLI: test files on disk, the `@salesforce/core` connection (`connectionClient`), draft documents (.docx). CLI code imports from `src/node/index.js` (engine + adapters).
- `src/commands/regress/` - thin oclif commands that load YAML, call the engine, print results
- `src/browser/` - Playwright: frontdoor login session, `PlaywrightPage` (the CLI's `BrowserPage`), its locators (`locate.ts`), recorder, failure banner
- `src/engine/author/` - AI authoring shared by `create` and `convert`: org metadata context, prompts, Anthropic model, draft splitting
- `src/cli/` - CLI-only helpers (API key lookup, shared create/convert command code, terminal output)
- `test/` - unit tests for the engine (mock Connection). Browser step tests run against Lightning-like HTML fixtures with **both** drivers (Playwright and the in-page script), so they stay equivalent

## Test file format (v1)

```yaml
name: Large opp routes to Finance
tags: [opportunity, approvals]
steps:
  - api.create:
      sobject: Account
      as: acme
      fields: { Name: 'Regress Test Acme' }
  - api.create:
      sobject: Opportunity
      as: opp
      fields: { Name: 'Regress Big Opp', AccountId: $acme.Id, Amount: 60000, StageName: Prospecting, CloseDate: '+30d' }
  - api.query:
      soql: "SELECT StageName FROM Opportunity WHERE Id = '$opp.Id'"
      as: result
  - assert.equals: { actual: $result.records.0.StageName, expected: Prospecting }
  - browser.goto: /lightning/r/Opportunity/$opp.Id/view
  - browser.expectVisible: { text: 'Submit for Approval' }
```

- `as:` stores a step result in a variable; `$name.path` reads it
- Index into lists with `.0` (`$result.records.0.Name`). `[0]` also works, but only in block style or quoted - inside `{ ... }` YAML treats `[ ]` as syntax
- `params:` defines test-level variables; `$run.id` is a short unique id per run, used to keep record names unique (`Name: "Regress Acme $run.id"`)
- A step can have an optional `name:` for readability; `--suite <name>` selects tests by tag
- `api.track` registers records created outside `api.create` (e.g. via the UI) for cleanup
- `kind: task` (default `test`): tasks change the org on purpose and are not cleaned up. Task steps are idempotent: `api.upsert` (find by `match`, create or update only what differs), `setting.set` (custom setting values for org / profile / user, or a list setting by `name`), `permissionset.assign` - each reports created / updated (old -> new) / unchanged
- `assert.record` checks a saved record's fields in one step (`id` or `where`, `count`, `populated`, `blank`, `values`); prefer it over `api.query` + several asserts
- Relative dates like `+30d` resolve at run time
- Every record created by `api.create` is tracked and deleted at the end of the run (reverse order), even on failure

## Safety rules

- Refuse to run against a production org unless the test or command explicitly sets `allowProduction: true` / `--allow-production`
- Always clean up created records
- Never log access tokens

## Output

- Human-readable pass/fail per test and step in the terminal
- `--json` (standard sf flag) for CI
- JUnit XML report option (M2) for CI systems
- Screenshots on browser step failure saved to `./regress-results/`

## Recording (M2) - how it works

- (CLI) Do NOT build a recorder from scratch. Use Playwright's built-in recorder (codegen / `page.pause()` inspector) in a browser already logged in via frontdoor.
- User clicks through the test and adds checks with the recorder's assert tools (visible / text / value).
- On stop, post-process the raw recording into a replayable YAML test:
  - Replace brittle selectors (dynamic Lightning IDs, deep shadow DOM paths) with Salesforce-aware ones: field label, field API name, button/action label, record page tab names
  - Detect records created during the session (query records created by the running user since the recording started) and turn them into variables + automatic cleanup
  - Turn typed values into parameters (with unique suffixes) so reruns don't collide with earlier runs
  - Optional AI pass to suggest extra assertions
- Raw Playwright recordings of Lightning are brittle - this post-processing is the core value, spend the effort here.
- Later: `sf regress import <file>.spec.js` to pull in recordings from Salesforce's UI Script Recorder VS Code extension using the same post-processing.

## Creating from text or documents (M3)

- Two ways in, one pipeline: `create` takes a plain-English string, `convert` takes documents. Both produce the same YAML as `record`.
- Users drop drafts into `tests/drafts/` - `.docx`, `.md`, `.txt`. A file can hold one or many tests (split on headings or numbered test cases).
- `sf regress convert` processes every draft in the folder; `--file` does one.
- Pipeline:
  1. Parse the doc to text (use `mammoth` for .docx)
  2. AI (user's own Anthropic key) drafts YAML steps, using org metadata (objects, fields, record types, buttons, approval processes) to resolve real API names
  3. Verification run against the sandbox to confirm each step works; capture selectors and fill in details
  4. Anything ambiguous is flagged to the user as a question, never guessed (e.g. "Step 3: which approval process?")
  5. Save YAML to `tests/`, move the source doc to `tests/drafts/converted/`
- Generated YAML should be readable - users will review it in PRs.

## Milestones

- **M1:** `sf regress run` with API steps + asserts + variables + cleanup against a dev org. No browser, no AI.
- **M2:** Browser steps via Playwright + frontdoor login, `sf regress record` (see Recording above), screenshots on failure, JUnit output
- **M3:** `sf regress create` + `sf regress convert` - AI turns plain English or documents into YAML (see Creating from text or documents above)
- **M4:** `sf regress generate` - propose tests from validation rules, flows, approval processes, required fields
- **M5:** Self-healing - when a replay fails, AI proposes an updated step for the user to approve

M3's remaining live checks, M4 and M5 are paused while the extension is built (CLI work).

### Extension milestones (current focus)

- **E1 - Spike:** bare extension that proves the two risky parts against the dev org: a SOQL query with the tab's session, and a create-via-UI (click New, fill a field, Save) on a Lightning page driven through `chrome.debugger`. Go/no-go for the approach.
- **E2 - Engine split:** make the shared engine browser-safe; browser-driver interface with a Playwright driver (CLI) and a CDP driver (extension); script source interface (files for the CLI, GitHub for the extension)
- **E3 - Run from the extension + tasks:** connect a GitHub repo, list scripts, run one on the current org (plan, prod confirmation, run log). Add `kind: task` and task steps (upsert, custom setting values, permission set assignment).
- **E4 - Create from a description** in the side panel (the M3 AI pipeline, preferring API steps), verified in a sandbox, committed to GitHub
- **E5 - Record** in the extension

## Working rules for Claude

- Work milestone by milestone; don't start the next one until the current one runs end to end against the dev org
- Keep PROGRESS.md up to date: tick items off as they're done, and add gaps or follow-ups as they come up
- Keep the engine free of CLI dependencies, and (from E2) free of Node and Playwright imports so the extension can use it
- Write unit tests for every step type
- Prefer small, readable modules over clever abstractions
