/**
 * Creating and changing scripts by describing them: a conversation with the AI in the side panel.
 *
 * The person describes the steps (or the change to an existing script); the AI reads the org's
 * metadata, asks when it is unsure, drafts the script and tries it on the org (tests always; tasks
 * only when the person says so, because their changes are kept). The person sees the steps in
 * plain English and can ask for changes until they save it to the repo. Never in production.
 */
import { anthropicModel } from '../../src/engine/author/anthropic.js';
import { authorTest, type AuthorResult } from '../../src/engine/author/create.js';
import { describeStep } from '../../src/engine/describe.js';
import { parseTest } from '../../src/engine/loader.js';
import { isProduction, type RunEvent } from '../../src/engine/runner.js';
import type { OrgClient, OrgInfo, StepResult, TestDefinition } from '../../src/engine/types.js';
import { $, append, button, errorText, fileSlug, fillList, type Tone } from './dom.js';
import type { ScriptFile } from './github.js';
import { addRun, type LogLine } from './history.js';
import { metadataSource, type OrgSession } from './org.js';
import { GROUPS } from './repo-setup.js';
import { tabSession } from './tab-transport.js';

export type CreateDeps = {
  connectOrg(): Promise<{ tab: chrome.tabs.Tab; session: OrgSession; client: OrgClient; org: OrgInfo }>;
  anthropicKey(): string | undefined;
  /** FORCECLAW.md from the scripts repo, if there is one. */
  teamNotes(): Promise<string | undefined>;
  /** Commits the FORCECLAW.md template and opens it on GitHub to fill in. */
  addTeamNotes(): Promise<void>;
  /** Commits the script and shows it selected in the list. */
  saveScript(path: string, text: string, sha?: string): Promise<void>;
  existingPaths(): string[];
  openEditor(group: string, file?: ScriptFile, text?: string): void;
  /** Back to the script list. */
  close(): void;
  stepLine(step: StepResult): { text: string; tone: Tone };
};

const PLACEHOLDERS: Record<string, string> = {
  tests:
    'e.g. Create an Opportunity over $50,000 and check it goes to the Finance approval queue. Or paste the test steps from a test plan.',
  deploy:
    'e.g. Look up the Partner record type id on Account and put it in the Partner_RT__c field of the Record Type IDs custom setting (org default). Or paste the manual steps from the deployment doc.',
  refresh:
    'e.g. Set the Endpoint__c of the Integration Settings custom setting to https://test.example.com, and give integration@acme.com.qa the Integration User permission set.',
};

type Conversation = {
  group: string;
  kind: 'test' | 'task';
  existing?: { file: ScriptFile; text: string };
  /** Set when the person closes the panel: late replies are ignored. */
  closed: boolean;
  result?: AuthorResult;
  /** Waiting for the person to review a draft: resolve with a change, or undefined to finish. */
  review?: (change: string | undefined) => void;
  answer?: (answers: string[]) => void;
  confirmRun?: (run: boolean) => void;
};

let deps: CreateDeps;
let current: Conversation | undefined;

const chat = (message: string, tone: Tone = '', className = ''): HTMLElement =>
  append($('chat'), message, tone, className);

function setSendState(enabled: boolean, label: string, placeholder?: string): void {
  const sendButton = button('chat-send');
  sendButton.disabled = !enabled;
  sendButton.textContent = label;
  const input = $<HTMLTextAreaElement>('chat-input');
  input.disabled = !enabled;
  if (placeholder !== undefined) input.placeholder = placeholder;
}

function hidePrompts(): void {
  $('questions').hidden = true;
  $('run-ask').hidden = true;
  $('draft').hidden = true;
}

/** Opens the conversation for a new script in `group`, or to change `existing`. */
export function openCreate(group: string, existing?: { file: ScriptFile; text: string }): void {
  closeConversation();
  let kind: 'test' | 'task' = group === 'tests' ? 'test' : 'task';
  if (existing) {
    try {
      kind = parseTest(existing.text, existing.file.path).kind;
    } catch {
      // An invalid script can still be fixed by describing the fix.
    }
  }
  current = { group, kind, existing, closed: false };
  $('create').hidden = false;
  $('chat').replaceChildren();
  hidePrompts();
  $('create-title').textContent = existing
    ? `Change ${existing.file.path}`
    : `New ${group === 'tests' ? 'regression test' : group === 'deploy' ? 'deployment task' : 'refresh task'}`;
  $('create-hint').textContent = existing
    ? 'Say what to change. The AI updates the script and shows you the steps before you save.'
    : 'Describe the steps in plain English, or paste them from a doc. The AI looks at this org, asks if anything is unclear, and shows you the steps before you save.';
  const input = $<HTMLTextAreaElement>('chat-input');
  input.value = '';
  setSendState(
    true,
    existing ? 'Change it' : 'Write it',
    existing ? 'e.g. Also give the Finance Manager profile the same value.' : PLACEHOLDERS[group] ?? ''
  );
  input.focus();
}

/** Ends any conversation in progress (pending prompts resolve so the AI loop finishes quietly). */
export function closeConversation(): void {
  const c = current;
  current = undefined;
  $('create').hidden = true;
  if (!c) return;
  c.closed = true;
  c.review?.(undefined);
  c.answer?.([]);
  c.confirmRun?.(false);
}

// ---- The conversation ------------------------------------------------------------------------------

async function start(c: Conversation, request: string): Promise<void> {
  const apiKey = deps.anthropicKey();
  if (!apiKey) throw new Error('Paste your Anthropic API key first.');
  const { tab, session, client, org } = await deps.connectOrg();
  if (isProduction(org)) {
    throw new Error(
      `${org.name} is a production org. Create and change scripts in a sandbox; production only runs saved ones.`
    );
  }
  chat(`Working in ${org.name}${org.isSandbox ? ' (sandbox)' : ''}.`, 'dim');
  const teamNotes = await deps.teamNotes();
  if (teamNotes) chat("Using your team's notes (FORCECLAW.md).", 'dim');
  else offerTeamNotes();

  const result = await authorTest({
    request,
    kind: c.kind,
    existing: c.existing?.text,
    teamNotes,
    model: anthropicModel({ apiKey, browser: true, keyHint: 'Check the key in Settings.' }),
    metadata: metadataSource(session, client),
    ask: (questions) => askQuestions(c, questions),
    verify: {
      client,
      options: { onEvent: runRecorder(c, org), browser: async () => tabSession(tab.id as number, session.uiOrigin) },
    },
    confirmRun: (test) => askToRun(c, test, org),
    review: (draft) => review(c, draft, org),
    onProgress: (message) => {
      if (!c.closed) chat(`${message}...`, 'dim');
    },
    maxQuestionRounds: 5,
  });
  if (c.closed) return;
  if (result.status === 'questions') {
    chat('Stopped: the AI needs answers to write this. Describe it again with more detail.', 'err');
    for (const q of result.questions) chat(`- ${q}`, 'err');
  }
}

/** No FORCECLAW.md yet: offer to add the template (once per panel). */
let offeredNotes = false;
function offerTeamNotes(): void {
  if (offeredNotes) return;
  offeredNotes = true;
  const line = chat(
    'Tip: add FORCECLAW.md to your repo with notes about your org (users, environments, conventions). The AI reads it every time. ',
    'dim'
  );
  const add = document.createElement('button');
  add.className = 'link';
  add.textContent = 'Add it';
  add.onclick = (): void => {
    add.disabled = true;
    deps
      .addTeamNotes()
      .then(() => {
        line.textContent =
          'Added FORCECLAW.md and opened it on GitHub - fill it in and commit. It is used from the next conversation.';
      })
      .catch((error) => chat(errorText(error), 'err'));
  };
  line.append(add);
}

/** Shows each question with an answer box; resolves with the answers. */
function askQuestions(c: Conversation, questions: string[]): Promise<string[]> {
  if (c.closed) return Promise.resolve([]);
  hidePrompts();
  chat('The AI has some questions:', '', 'ai');
  const box = $('question-list');
  box.replaceChildren();
  const inputs = questions.map((question, i) => {
    const label = document.createElement('label');
    label.textContent = `${i + 1}. ${question}`;
    const input = document.createElement('input');
    input.type = 'text';
    input.placeholder = 'Leave blank to let the AI decide';
    box.append(label, input);
    return input;
  });
  $('questions').hidden = false;
  inputs[0]?.focus();
  return new Promise((resolve) => {
    c.answer = (answers): void => {
      c.answer = undefined;
      $('questions').hidden = true;
      resolve(answers);
    };
    button('answers-send').onclick = (): void => {
      const answers = inputs.map((input) => input.value);
      questions.forEach((q, i) => chat(`${q}\n→ ${answers[i].trim() || '(AI decides)'}`, '', 'you'));
      c.answer?.(answers);
    };
  });
}

/** A task's trial run changes the org for real, so ask first. */
function askToRun(c: Conversation, test: TestDefinition, org: OrgInfo): Promise<boolean> {
  if (c.closed) return Promise.resolve(false);
  hidePrompts();
  $('run-ask-org').textContent = org.name;
  fillList($('run-ask-plan'), test.steps.map(describeStep));
  $('run-ask').hidden = false;
  $('run-ask').scrollIntoView({ block: 'nearest' });
  return new Promise((resolve) => {
    c.confirmRun = (run): void => {
      c.confirmRun = undefined;
      $('run-ask').hidden = true;
      chat(run ? 'Run it on this org.' : "Don't run it yet.", '', 'you');
      resolve(run);
    };
    button('run-ask-yes').onclick = (): void => c.confirmRun?.(true);
    button('run-ask-no').onclick = (): void => c.confirmRun?.(false);
  });
}

/** Run events go to the chat, and task runs to the history (their changes are kept). */
function runRecorder(c: Conversation, org: OrgInfo): (event: RunEvent) => void {
  let lines: LogLine[] = [];
  return (event) => {
    if (c.closed) return;
    if (event.type === 'test:start') lines = [];
    if (event.type === 'step:end') {
      const line = deps.stepLine(event.step);
      lines.push(line);
      chat(line.text, line.tone, 'run');
    }
    if (event.type === 'test:end' && c.kind === 'task') {
      void addRun({
        at: new Date().toISOString(),
        script: `${event.result.name} (while writing it)`,
        path: c.existing?.file.path,
        kind: 'task',
        org: org.name,
        orgId: org.orgId,
        production: false,
        user: org.username,
        status: event.result.status,
        lines,
      });
    }
  };
}

function statusLine(result: AuthorResult, org: OrgInfo): { text: string; tone: Tone } {
  const v = result.verification;
  if (result.status === 'org_mismatch') {
    return { text: `The script looks right, but ${org.name} didn't behave as described (see the notes).`, tone: 'err' };
  }
  if (result.status === 'unverified') {
    const failed = v?.steps.find((s) => s.status === 'failed');
    const why = failed ? `step ${failed.index}: ${failed.error ?? 'failed'}` : v?.error ?? result.notes.at(-1) ?? '';
    return { text: `Still failing after the AI's fixes - ${why}`, tone: 'err' };
  }
  if (!v) return { text: 'Not run yet. You can run it from the list after saving.', tone: 'dim' };
  return result.test?.kind === 'task'
    ? { text: `✓ Ran on ${org.name}. Its changes are kept.`, tone: 'ok' }
    : { text: `✓ Passed on ${org.name}. The records it created were deleted.`, tone: 'ok' };
}

/** Shows the draft in plain English; resolves with a requested change, or undefined when done. */
function review(c: Conversation, result: AuthorResult, org: OrgInfo): Promise<string | undefined> {
  if (c.closed) return Promise.resolve(undefined);
  c.result = result;
  hidePrompts();
  const test = result.test;
  $('draft-name').textContent = test?.name ?? 'Draft';
  $('draft-desc').textContent = test?.description ?? '';
  fillList($('draft-steps'), test ? test.steps.map(describeStep) : []);
  fillList($('draft-notes'), result.notes);
  $('draft-notes-head').hidden = result.notes.length === 0;
  const status = statusLine(result, org);
  $('draft-status').textContent = status.text;
  $('draft-status').className = status.tone;
  $('draft-yaml').textContent = result.yaml ?? '';
  $('draft-file-row').hidden = Boolean(c.existing);
  const file = $<HTMLInputElement>('draft-file');
  if (!c.existing && !file.value && test) file.value = fileSlug(test.name);
  const folder = GROUPS.find((g) => g.key === c.group)?.folder ?? '';
  $('draft-folder').textContent = `Saved as ${folder}<file name>.yaml`;
  button('draft-save').disabled = !test;
  $('draft').hidden = false;
  chat('Here is the script. Save it, or say what to change.', '', 'ai');
  $('draft').scrollIntoView({ block: 'start' });
  setSendState(true, 'Ask for this change', 'e.g. Use the System Administrator profile instead of the org default.');
  return new Promise((resolve) => {
    c.review = (change): void => {
      c.review = undefined;
      $('draft').hidden = true;
      resolve(change);
    };
  });
}

// ---- Buttons ----------------------------------------------------------------------------------------

async function send(): Promise<void> {
  const c = current;
  if (!c) return;
  const input = $<HTMLTextAreaElement>('chat-input');
  const text = input.value.trim();
  if (!text) return;

  if (!deps.anthropicKey()) {
    chat('Save your Anthropic API key at the top of the panel first (one time).', 'err');
    return;
  }
  input.value = '';
  chat(text, '', 'you');
  setSendState(false, 'Working...');

  if (c.review) {
    c.review(text);
    return;
  }
  try {
    await start(c, text);
  } catch (error) {
    if (!c.closed) chat(errorText(error), 'err');
  } finally {
    if (current === c && !c.review) setSendState(true, c.result ? 'Ask for a change' : 'Write it');
  }
}

async function save(): Promise<void> {
  const c = current;
  const result = c?.result;
  if (!c || !result?.yaml || !result.test) return;
  let path = c.existing?.file.path;
  if (!path) {
    const slug = fileSlug($<HTMLInputElement>('draft-file').value);
    if (!slug) throw new Error('Give the file a name.');
    path = `${GROUPS.find((g) => g.key === c.group)?.folder ?? ''}${slug}.yaml`;
    if (deps.existingPaths().includes(path)) throw new Error(`${path} already exists. Pick another name.`);
  }
  await deps.saveScript(path, result.yaml, c.existing?.file.sha);
  closeConversation();
}

export function initCreate(dependencies: CreateDeps): void {
  deps = dependencies;
  button('chat-send').addEventListener('click', () => void send());
  $('chat-input').addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) void send();
  });
  button('draft-save').addEventListener('click', () => {
    button('draft-save').disabled = true;
    save()
      .catch((error) => chat(errorText(error), 'err'))
      .finally(() => {
        button('draft-save').disabled = false;
      });
  });
  button('draft-edit').addEventListener('click', () => {
    const c = current;
    if (!c?.result?.yaml) return;
    const { group, existing } = c;
    const yaml = c.result.yaml;
    closeConversation();
    deps.openEditor(group, existing?.file, yaml);
  });
  button('create-close').addEventListener('click', () => {
    closeConversation();
    deps.close();
  });
  button('create-yaml').addEventListener('click', () => {
    const c = current;
    if (!c) return;
    closeConversation();
    deps.openEditor(c.group, c.existing?.file, c.existing?.text);
  });
}
