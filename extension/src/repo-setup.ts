/**
 * The layout of a scripts repo, and the starter files the extension writes into an empty one.
 */

export type ScriptGroup = { key: string; title: string; folder: string };

/** Folders the side panel groups scripts by. Anything else that is YAML shows under "Other scripts". */
export const GROUPS: ScriptGroup[] = [
  { key: 'tests', title: 'Regression tests', folder: 'tests/' },
  { key: 'deploy', title: 'Deployment tasks', folder: 'tasks/deploy/' },
  { key: 'refresh', title: 'Sandbox refresh tasks', folder: 'tasks/refresh/' },
];

export function groupOf(path: string): ScriptGroup {
  return GROUPS.find((g) => path.startsWith(g.folder)) ?? { key: 'other', title: 'Other scripts', folder: '' };
}

/** "tasks/deploy/imdrf-record-type-ids.yaml" -> "imdrf-record-type-ids" (relative to its group folder). */
export function displayName(path: string): string {
  const group = groupOf(path);
  return path.slice(group.folder.length).replace(/\.ya?ml$/i, '');
}

const README = `# Salesforce scripts for ForceClaw Steps

This repo holds saved, repeatable Salesforce steps. The ForceClaw Steps Chrome extension reads
them from here and runs them against the org open in your browser tab.

| Folder | What goes there | After a run |
| --- | --- | --- |
| \`tests/\` | Regression tests: do things in the org and check the results | Records the test created are deleted |
| \`tasks/deploy/\` | Manual deployment steps (custom settings, permission set assignments, ...), run in QA, then UAT, then Prod | Changes are kept |
| \`tasks/refresh/\` | Steps to run after a sandbox refresh (custom settings, named credentials, ...) | Changes are kept |

\`FORCECLAW.md\` holds your team's notes for the AI that writes scripts (conventions, users,
environments). Keep it up to date - it is read every time a script is created or changed.

Inside each folder you can make your own folders to group scripts (\`tests/Account Tests/\`,
\`tests/Nov 2026 Release/\`); the extension shows them as folders.

Each script is one YAML file, reviewed like code. Write them by hand for now; creating them in the
extension (describe in plain English, or record yourself doing it) is coming.

## Setup (for each person)

1. Install the ForceClaw Steps Chrome extension.
2. Create a fine-grained GitHub token with **Contents: Read and write** on this repo only
   (the extension links to a pre-filled form).
3. Open the extension's side panel on a Salesforce tab and paste the repo name and token.

The token stays in your browser. Salesforce access uses the session of the tab you are logged in
to - no Salesforce passwords are stored anywhere.

## Safety

- Production orgs only run saved scripts, after showing the plan and asking you to type the org's name.
- Never put passwords or client secrets in a script. Scripts ask for secrets when they run.
`;

const EXAMPLE_TEST = `name: New account through the UI
description: Creates an Account on the New Account form, checks it was saved, then deletes it.
tags: [example]
params:
  accountName: 'ForceClaw Steps $run.id'
steps:
  - browser.goto: /lightning/o/Account/new
  - browser.fill: { field: Account Name, value: $accountName }
  - browser.click: { button: Save }
  - browser.captureRecord: acct
  - assert.record:
      sobject: Account
      id: $acct.Id
      values: { Name: $accountName }
`;

const DEPLOY_README = `# Deployment tasks

Manual steps a deployment needs, saved once (usually while doing them in QA) and run again in UAT
and Prod. Typical: custom setting values, permission set assignments, record type ids in settings.
`;

const REFRESH_README = `# Sandbox refresh tasks

Steps to run after a sandbox is refreshed: custom setting values, named credential endpoints,
integration users' emails, scheduled jobs, and so on.
`;

/** The team's notes for the AI: read at the start of every "+ New" / "Change it" conversation. */
export const TEAM_NOTES = 'FORCECLAW.md';

export const TEAM_NOTES_TEMPLATE = `# Notes for the ForceClaw Steps AI

The AI reads this file every time someone creates or changes a script with "+ New" or "Change it".
Write down what it can't learn from the org itself: your conventions, people, environments, and
things to always or never do. Plain English is fine. Delete the examples that don't apply.

## Our org

- Example: We use Opportunity record types "New Business" and "Renewal"; most tests should use New Business.
- Example: Integration user: integration@acme.com (in sandboxes the username ends in .<sandbox name>, e.g. integration@acme.com.qa).

## Environments

- Example: Sandboxes: dev, qa, uat. Production is "Acme Corp".
- Example: Endpoints - QA: https://qa.api.acme.com, UAT: https://uat.api.acme.com, Prod: https://api.acme.com

## Conventions

- Example: Test record names start with "ZZ Test".
- Example: Name deployment tasks after the Jira ticket, e.g. "SF-1234 Partner record type setting".

## Always / never

- Example: Never change the System Administrator profile's settings.
- Example: Always check custom setting changes with assert.record after setting them.
`;

export const STARTER_FILES: Array<{ path: string; content: string }> = [
  { path: 'README.md', content: README },
  { path: TEAM_NOTES, content: TEAM_NOTES_TEMPLATE },
  { path: 'tests/example-new-account.yaml', content: EXAMPLE_TEST },
  { path: 'tasks/deploy/README.md', content: DEPLOY_README },
  { path: 'tasks/refresh/README.md', content: REFRESH_README },
];

/** What "New" starts from in each tab. Each is a valid script, so it can be run as-is. */
export const TEMPLATES: Record<string, string> = {
  tests: `name: Describe what this test checks
description: One or two sentences for whoever reviews or runs it.
tags: []
params:
  accountName: 'Regress Account $run.id'
steps:
  - api.create:
      sobject: Account
      as: acct
      fields: { Name: $accountName }
  - assert.record:
      sobject: Account
      id: $acct.Id
      values: { Name: $accountName }
`,
  deploy: `kind: task
name: Describe the deployment step
description: What this changes, and which release needs it.
tags: []
steps:
  # Example: put a record type id into a custom setting (org default).
  # - name: Find the record type
  #   assert.record: { sobject: RecordType, where: "SobjectType = 'Account' AND DeveloperName = 'Partner'", count: 1, as: rt }
  # - setting.set:
  #     setting: My_Setting__c
  #     for: org
  #     values: { Partner_Record_Type__c: $rt.Id }
  - api.query: "SELECT Id FROM Organization"
`,
  refresh: `kind: task
name: Describe the refresh step
description: What has to be fixed after a sandbox refresh.
tags: []
steps:
  # Example: point an integration setting at the sandbox endpoint, and give a user a permission set.
  # - setting.set:
  #     setting: Integration_Settings__c
  #     for: org
  #     values: { Endpoint__c: https://test.example.com }
  # - permissionset.assign: { permissionSet: Integration_User, user: integration@acme.com.qa }
  - api.query: "SELECT Id FROM Organization"
`,
};
