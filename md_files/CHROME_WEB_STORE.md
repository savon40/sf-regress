# Publishing ForceClaw Steps to the Chrome Web Store

How to get the extension from "Load unpacked" to an install link people can click. Written 2026-12-07; check Google's docs (links at the end) for anything that has changed since.

## The short version

1. Fix the things in "Before the first upload" below (an unused permission, icons, a privacy policy page).
2. Register a Chrome Web Store developer account: one-time $5 fee, 2-step verification on the Google account.
3. Build, zip `extension/dist`, upload it in the Developer Dashboard.
4. Fill in the store listing, the privacy tab (one justification per permission) and distribution.
5. Submit for review. Start with **Unlisted** or **Private** visibility so only people with the link (or your testers) can install it.
6. Wait for review: usually days, sometimes weeks for an extension like this (it reads Salesforce pages on every Salesforce domain).
7. Every later release: bump `version` in the manifest, upload a new zip, submit, wait for review again.

## Before the first upload

Things in the code and repo that would get the submission rejected, slow the review, or look bad on the listing.

### Must fix

- [ ] **Remove the `debugger` permission** from `extension/static/manifest.json`. Nothing in `extension/src` uses `chrome.debugger` any more (the content-script driver replaced it), and it shows users the warning "Read and change all your data... access the page debugger backend". Reviewers ask for a justification of every permission and reject unused ones.
- [x] **Don't record password fields.** Done: the recorder never reads a password field's value; the step is kept empty, with a note to fill it in from a secret. The privacy form asks about passwords, and the policy says they aren't recorded.
- [ ] **Icons.** The manifest has none, so the toolbar and the store show a grey letter. Add `icons` (16, 32, 48, 128 px PNG) to the manifest and `action.default_icon`. The store also needs the 128 px icon on its own.
- [ ] **A privacy policy page at a public URL.** Required because the extension handles authentication information (the Salesforce session, a GitHub token, an Anthropic key) and page content. A GitHub Pages page or a page on the company site is enough. What it must say is in "Privacy policy" below.
- [ ] **Production build.** `extension/build.mjs` writes source maps (`sourcemap: true`). Ship without them (or keep them out of the zip): the zip is smaller and review is quicker. Minifying is allowed; obfuscating is not. Keep the code readable.
- [ ] **Version.** `0.0.1` is fine for the first upload. Every later upload needs a higher `version`.

### Should fix

- [ ] **The name.** Check that "ForceClaw Steps" is OK to use. The store rejects names and listings that could be confused with someone else's brand, and Salesforce owns marks that start with "Force" (Force.com). The description can say "for Salesforce", but the name and icon shouldn't look like Salesforce's own. The listing must not use the Salesforce logo or cloud.
- [ ] **`md_files/SECURITY.md`** still points to Salesforce's vulnerability page (left over from the plugin template). Change it to your own contact; the store listing can link to it.
- [ ] **Ask for less up front, if you can.** Broad host permissions make the review longer. The Salesforce wildcards are needed (every org has its own subdomain), but `https://api.anthropic.com/*` could become an optional permission requested when someone saves an Anthropic key. Not required, just quicker reviews and a shorter install warning.
- [ ] **A zip script**, so each release is the same: `yarn build:extension`, then zip the contents of `extension/dist` without the `.map` files, with `manifest.json` at the top level of the zip.

## 1. Developer account

- Go to the [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole) with the Google account that should own the extension.
- Pay the one-time $5 registration fee and accept the developer agreement.
- Turn on 2-step verification for that Google account (required to publish).
- **Publisher name and contact email** are shown on the listing. Use a company/team email, not a personal one.
- **Trader or non-trader**: the dashboard asks whether you're selling or offering this as a business (EU consumer law). If it's a product of a company, declare trader and give the business address, phone and email. They're shown to EU users.
- **Personal account vs group publisher**: if more than one person should be able to publish updates, set up a group publisher (owned by a Google Group) now. Moving an extension between owners later is harder.
- Optional: verify your website domain in Google Search Console and link it, so the listing shows the verified site.

## 2. Upload

- `yarn build:extension`, then zip the contents of `extension/dist` (the zip's top level has `manifest.json`, `sidepanel.html`, `sidepanel.js`, `background.js`, the icons).
- Dashboard > **New item** > upload the zip. This creates the extension's permanent ID. The unpacked version you load today has a different ID, so people will reinstall from the store once.

## 3. Store listing

| Field                    | What to put                                                                                                                                                                                                                                                                                                                                          |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Name                     | From the manifest                                                                                                                                                                                                                                                                                                                                    |
| Summary                  | From the manifest `description` (132 characters max)                                                                                                                                                                                                                                                                                                 |
| Description              | What it does and for whom: saved Salesforce steps (regression tests, deployment tasks, sandbox refresh tasks), kept in your own GitHub repo, run on the org you're logged into; record them or describe them to AI. Say plainly what it needs: a GitHub repo and token, optionally your own Anthropic API key, and that production orgs are run-only |
| Category                 | Developer Tools (or Workflow & Planning)                                                                                                                                                                                                                                                                                                             |
| Language                 | English                                                                                                                                                                                                                                                                                                                                              |
| Icon                     | 128 x 128 PNG                                                                                                                                                                                                                                                                                                                                        |
| Screenshots              | At least 1, up to 5, 1280 x 800 (or 640 x 400). E.g. the side panel next to a Lightning page: the script list, a run passing, recording, the AI conversation. Use a dev org with made-up data - no customer names                                                                                                                                    |
| Small promo tile         | 440 x 280 PNG (optional, used if the store features it)                                                                                                                                                                                                                                                                                              |
| Homepage / support links | https://forceclaw.ai/steps (`website/steps/index.html`), and where to report problems                                                                                                                                                                                                                                                                |

## 4. Privacy tab

This is where most rejections come from. Everything here has to match what the code does and what the privacy policy says.

**Single purpose** (one sentence): "Save, record and run repeatable Salesforce steps - regression tests, deployment tasks and sandbox refresh tasks - on the Salesforce org the user is logged into."

**Permission justifications** (one per permission, after removing `debugger`):

| Permission                                                                                                  | Justification                                                                                                                                                                                                        |
| ----------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sidePanel`                                                                                                 | The extension's whole interface is a side panel next to the Salesforce tab.                                                                                                                                          |
| `cookies`                                                                                                   | Reads the Salesforce session cookie of the org in the active tab, to call that org's API as the logged-in user. The session is only sent to that same Salesforce org.                                                |
| `scripting`                                                                                                 | Injects the script that clicks, fills and checks fields in the user's Salesforce tab when they run a saved script, and the recorder when they record one.                                                            |
| `webNavigation`                                                                                             | While recording, re-adds the recorder after the Salesforce page loads a new page or a Setup frame, and notes which pages were visited.                                                                               |
| `tabs`                                                                                                      | Reads the active tab's URL to find which Salesforce org it is, waits for pages to finish loading during a run, and opens GitHub and Anthropic pages during setup.                                                    |
| `storage`                                                                                                   | Keeps the user's settings (repo, GitHub token, Anthropic key) and run history in this browser.                                                                                                                       |
| Host: Salesforce domains (`*.salesforce.com`, `*.force.com`, `*.salesforce-setup.com`, `*.visualforce.com`) | Every Salesforce org has its own subdomain on these domains, and Setup pages load in frames on `salesforce-setup.com` / `visualforce.com`. The extension only acts on the tab the user starts a run or recording in. |
| Host: `api.anthropic.com`                                                                                   | Sends the user's description and the org's object/field metadata to Anthropic, with the user's own API key, when they ask the AI to write or change a script.                                                        |

GitHub (`api.github.com`) works without a host permission (GitHub's API allows cross-origin requests), so it isn't listed.

**Remote code**: "No, I am not using remote code." Everything is bundled by esbuild; the Anthropic SDK is bundled, not loaded from a CDN. Keep it that way: no `eval`, no scripts fetched at run time. Scripts from the repo are YAML data run by the bundled engine, not code.

**Data usage** - tick what the extension handles, even though it stays on the user's machine or goes only to services the user chose:

- **Authentication information**: yes (Salesforce session, GitHub token, Anthropic key).
- **Website content**: yes (reads Salesforce pages to run and record steps; records the values typed while recording).
- **User activity**: yes (records clicks and typed values while the user is recording, only then).
- **Personally identifiable information**: possibly. Run history stores the Salesforce username. Tick it if in doubt.
- Health, financial, location, communications: no.

Then certify the three statements: data isn't sold, isn't used for purposes unrelated to the single purpose, and isn't used to work out creditworthiness. These are true as the code stands: there is no ForceClaw server, and nothing is sent anywhere except the user's Salesforce org, their GitHub repo and (only when they use the AI) Anthropic.

**Changing this later**: if a future version handles data differently (e.g. a ForceClaw server, analytics, a hosted AI key), the privacy tab and the policy have to be updated before that version ships, and existing users told. Google's 2026 policy update requires telling users about changes in data handling after install.

## Privacy policy

The policy is `website/privacy/index.html` in this repo: one self-contained page (no external CSS or scripts). Publish it at **https://forceclaw.ai/privacy** and paste that URL into the dashboard's Privacy tab ("Privacy policy URL").

- Before publishing: set up the `privacy@forceclaw.ai` mailbox (or change the contact address on the page).
- Keep the page in step with the code: any change to what the extension sends where (a new service, analytics, a server) updates this page, its effective date and the Privacy tab before that version ships.

## 5. Distribution

| Visibility | Who can install                                                             | Use it for                                      |
| ---------- | --------------------------------------------------------------------------- | ----------------------------------------------- |
| Private    | Listed trusted testers (by email), or everyone in a Google Workspace domain | First testers, or a company that uses Workspace |
| Unlisted   | Anyone with the link; doesn't show in search                                | Beta with a handful of teams                    |
| Public     | Everyone; shows in search                                                   | Launch                                          |

All three go through the same review. Start Private or Unlisted, then switch to Public later in the dashboard.

Also set: regions (all, unless there's a reason not to), and that the extension is free.

Companies that manage Chrome can also force-install it for their admins by extension ID through the Google Admin console - worth mentioning to bigger customers.

## 6. Review

- Submit, then the status shows "Pending review". Google sends an email when it's published or rejected.
- Expect days, and longer for this extension: broad host permissions and recording what users type both get a closer look. Google's own guidance says broad host permissions and sensitive permissions lengthen reviews, and developers reported 3+ week waits in 2026.
- A rejection email names the policy (e.g. "Excessive permissions", "Missing privacy policy", "Purple Potassium" = excessive or unused permissions, "Yellow Zinc" = missing listing info). Fix it and resubmit; you can appeal if you think it's wrong.
- Option: "Defer publishing" on submit, so an approved version waits until you press Publish.

## 7. Releasing updates

1. Bump `version` in `extension/static/manifest.json` (e.g. `0.1.0` -> `0.1.1`).
2. Build, zip, upload in the dashboard (Package > Upload new package), submit.
3. After approval Chrome updates installed copies within a few hours.
4. **Adding a permission** (or a new host) disables the extension for existing users until they accept the new warning - batch permission changes and avoid them where an optional permission works.
5. Later: publish from CI with the Chrome Web Store API (a GitHub Actions job on a release tag that uploads the zip and submits it), instead of the dashboard.

## Checklist

- [ ] `debugger` permission removed
- [ ] Password fields not recorded
- [ ] Icons in the manifest (16/32/48/128)
- [ ] Production zip without source maps
- [ ] Name checked; SECURITY.md contact fixed
- [ ] Privacy policy published at https://forceclaw.ai/privacy (`website/privacy/index.html`), privacy@forceclaw.ai working
- [ ] Developer account: $5 fee, 2-step verification, trader declaration, publisher email
- [ ] Listing: description, category, 128 px icon, 1-5 screenshots (1280 x 800)
- [ ] Privacy tab: single purpose, 8 permission justifications, no remote code, data usage, certifications
- [ ] Visibility: Private or Unlisted first
- [ ] Submitted

## Links

- [Register your developer account](https://developer.chrome.com/docs/webstore/register)
- [Chrome Web Store review process](https://developer.chrome.com/docs/webstore/review-process)
- [Chrome Web Store policy updates 2026](https://developer.chrome.com/blog/cws-policy-updates-2026)
- [Program policies](https://developer.chrome.com/docs/webstore/program-policies)
- [Developer Dashboard](https://chrome.google.com/webstore/devconsole)
