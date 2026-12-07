/**
 * Recording in the extension: the person does the steps in their Salesforce tab, the in-page
 * recorder (src/engine/page-script/page.ts) reports each click and value, and this module shows
 * them live as plain-English steps. On Stop the recording becomes a script (src/engine/record/),
 * saved as recorded or handed to the AI to tidy up (for tasks: turn Setup clicks into API steps).
 * Never in production.
 */
import { describeStep } from '../../src/engine/describe.js';
import type { RecordEvent } from '../../src/engine/page-script/page.js';
import { pageRecordingToScript, scriptYaml, type PageRecordedScript } from '../../src/engine/record/index.js';
import { pageEventsToSteps, type PageRecording } from '../../src/engine/record/from-page.js';
import { isProduction } from '../../src/engine/runner.js';
import type { OrgClient, OrgInfo } from '../../src/engine/types.js';
import { $, append, button, errorText, fileSlug, fillList } from './dom.js';
import type { OrgSession } from './org.js';
import { GROUPS } from './repo-setup.js';
import { cleanFolder, fillFolderOptions, folderLabel } from './folders.js';
import type { ScriptFile } from './github.js';
import { tabTransport } from './tab-transport.js';

export type RecordDeps = {
  connectOrg(): Promise<{ tab: chrome.tabs.Tab; session: OrgSession; client: OrgClient; org: OrgInfo }>;
  saveScript(path: string, text: string): Promise<void>;
  existingPaths(): string[];
  scriptFiles(): ScriptFile[];
  /** The folder (in the tab's folder) a new script goes in by default. */
  defaultFolder(): string;
  /** Hands the recording to the AI conversation. */
  tidyWithAi(group: string, request: string, shown: string): void;
  close(): void;
};

type Session = {
  group: string;
  kind: 'test' | 'task';
  tabId: number;
  client: OrgClient;
  org: OrgInfo;
  recording: PageRecording;
  checking: boolean;
  stopped: boolean;
  /** Default folder for saving: the one selected when recording started. */
  folder: string;
  result?: PageRecordedScript;
};

let deps: RecordDeps;
let current: Session | undefined;

const status = (message: string, tone: 'ok' | 'err' | 'dim' | '' = ''): void => {
  append($('rec-log'), message, tone);
};

async function inAllFrames(
  tabId: number,
  action: 'start' | 'stop' | 'check' | 'endCheck',
  frameId?: number
): Promise<void> {
  await tabTransport(tabId).run({ op: 'record', action }, frameId);
}

function render(s: Session): void {
  const steps = pageEventsToSteps(s.recording).slice(1); // without the starting goto
  const lines = steps.map((step) => describeStep({ ...step, name: undefined }));
  fillList($('rec-steps'), lines.length ? lines : []);
  $('rec-empty').hidden = lines.length > 0;
  button('rec-undo').disabled = s.recording.events.length === 0;
}

// ---- Listening to the tab ------------------------------------------------------------------------

function onMessage(message: unknown, sender: chrome.runtime.MessageSender): void {
  const s = current;
  const event = (message as { forceClawRecord?: RecordEvent } | undefined)?.forceClawRecord;
  if (!s || s.stopped || !event || sender.tab?.id !== s.tabId) return;
  s.recording.events.push(event);
  if (event.kind === 'check') setChecking(s, false);
  render(s);
}

/** New pages (and classic Setup iframes) need the recorder again. */
function onCompleted(details: { tabId: number; frameId: number }): void {
  const s = current;
  if (!s || s.stopped || details.tabId !== s.tabId) return;
  void inAllFrames(s.tabId, 'start', details.frameId)
    .then(() => (s.checking ? inAllFrames(s.tabId, 'check', details.frameId) : undefined))
    .catch(() => {});
}

function onNavigated(details: { tabId: number; frameId: number; url: string }): void {
  const s = current;
  if (!s || s.stopped || details.tabId !== s.tabId || details.frameId !== 0) return;
  s.recording.navigations.push({ t: Date.now(), url: details.url });
}

function listen(on: boolean): void {
  if (on) {
    chrome.runtime.onMessage.addListener(onMessage);
    chrome.webNavigation.onCompleted.addListener(onCompleted);
    chrome.webNavigation.onCommitted.addListener(onNavigated);
    chrome.webNavigation.onHistoryStateUpdated.addListener(onNavigated);
  } else {
    chrome.runtime.onMessage.removeListener(onMessage);
    chrome.webNavigation.onCompleted.removeListener(onCompleted);
    chrome.webNavigation.onCommitted.removeListener(onNavigated);
    chrome.webNavigation.onHistoryStateUpdated.removeListener(onNavigated);
  }
}

function setChecking(s: Session, checking: boolean): void {
  s.checking = checking;
  button('rec-check').textContent = checking
    ? 'Now click the field or text to check (click here to cancel)'
    : 'Add a check';
  button('rec-check').classList.toggle('active', checking);
  if (!checking) void inAllFrames(s.tabId, 'endCheck').catch(() => {});
}

// ---- Start / stop ----------------------------------------------------------------------------------

export async function startRecording(group: string): Promise<void> {
  await cancelRecording();
  const { tab, session, client, org } = await deps.connectOrg();
  if (isProduction(org)) {
    throw new Error(`${org.name} is a production org. Record in a sandbox; production only runs saved scripts.`);
  }
  const tabId = tab.id as number;
  const kind = group === 'tests' ? 'test' : 'task';
  current = {
    group,
    kind,
    tabId,
    client,
    org,
    checking: false,
    stopped: false,
    folder: deps.defaultFolder(),
    recording: {
      baseUrl: session.uiOrigin,
      startUrl: tab.url ?? session.uiOrigin,
      startedAt: new Date().toISOString(),
      events: [],
      navigations: [],
    },
  };
  $('recorder').hidden = false;
  $('rec-live').hidden = false;
  $('rec-done').hidden = true;
  $('rec-log').replaceChildren();
  $('rec-title').textContent = `Recording a ${kind === 'test' ? 'regression test' : 'task'} on ${org.name}`;
  setChecking(current, false);
  render(current);
  listen(true);
  await inAllFrames(tabId, 'start');
  status('Recording. Do the steps in the Salesforce tab.', 'ok');
}

/** Stops listening, without keeping anything. */
export async function cancelRecording(): Promise<void> {
  const s = current;
  current = undefined;
  $('recorder').hidden = true;
  if (!s) return;
  listen(false);
  if (!s.stopped) await inAllFrames(s.tabId, 'stop').catch(() => {});
}

async function stop(): Promise<void> {
  const s = current;
  if (!s || s.stopped) return;
  // The last field typed into reports its value when the recorder stops.
  await inAllFrames(s.tabId, 'stop').catch(() => {});
  await new Promise((resolve) => setTimeout(resolve, 200));
  s.stopped = true;
  listen(false);
  render(s);
  if (s.recording.events.length === 0) {
    status('Nothing was recorded.', 'err');
    $('rec-live').hidden = true;
    return;
  }
  status('Looking for records you created...', 'dim');
  const name = `Recorded ${s.kind === 'test' ? 'test' : 'task'} ${s.recording.startedAt.slice(0, 10)}`;
  s.result = await pageRecordingToScript(s.client, s.org, s.recording, { name, kind: s.kind });
  $('rec-live').hidden = true;
  $('rec-done').hidden = false;
  fillList(
    $('rec-steps'),
    s.result.draft.steps.map((step) => describeStep(step))
  );
  fillList($('rec-notes'), s.result.notes);
  $('rec-notes-head').hidden = s.result.notes.length === 0;
  $<HTMLInputElement>('rec-name').value = '';
  $('rec-yaml').textContent = s.result.yaml;
  const root = GROUPS.find((g) => g.key === s.group)?.folder ?? '';
  fillFolderOptions(deps.scriptFiles(), root);
  $<HTMLInputElement>('rec-dir').value = folderLabel(s.folder);
  $('rec-folder').textContent = `Saved in ${root}<folder>/`;
  const tip =
    s.kind === 'task'
      ? 'Tip: "Tidy it up with AI" turns Setup clicks into API steps, which are faster and safe to run again.'
      : `Recorded ${s.result.steps} steps.`;
  status(tip, 'dim');
}

/** What the AI gets: the recording as a draft script, plus the records created and pages visited. */
function aiRequest(s: Session, result: PageRecordedScript, name: string): string {
  // Setup pages are iframes: the URLs the events happened on name them (e.g. /setup/ui/listCustomSettings.apexp).
  const urls = [
    s.recording.startUrl,
    ...s.recording.navigations.map((n) => n.url),
    ...s.recording.events.map((e) => e.url),
  ];
  const pages = [...new Set(urls)].map((url) => {
    try {
      const parsed = new URL(url);
      return parsed.pathname + parsed.search;
    } catch {
      return url;
    }
  });
  const created = result.created.map((r) => `- ${r.sobject} ${r.id}${r.name ? ` "${r.name}"` : ''}`);
  return [
    `I recorded myself doing this in the org. ${name ? `Call it "${name}".` : ''}`,
    `Turn it into a clean ${s.kind === 'task' ? 'task (kind: task)' : 'regression test'} that does the same thing.`,
    s.kind === 'task'
      ? 'Use API steps (setting.set, permissionset.assign, api.upsert, lookups) instead of the clicks wherever there is an API, and make it safe to run again. Keep browser steps only for things with no API.'
      : 'Keep the browser steps for what the test is about, use API steps for setup data, and keep my checks.',
    '',
    'What the recorder captured:',
    '```yaml',
    result.yaml.trim(),
    '```',
    '',
    `Pages I visited:\n${pages.map((p) => `- ${p}`).join('\n')}`,
    created.length ? `Records I created while recording:\n${created.join('\n')}` : '',
  ]
    .filter((line) => line !== undefined)
    .join('\n');
}

export function initRecord(dependencies: RecordDeps): void {
  deps = dependencies;
  button('rec-stop').addEventListener('click', () => {
    stop().catch((error) => status(errorText(error), 'err'));
  });
  button('rec-check').addEventListener('click', () => {
    const s = current;
    if (!s || s.stopped) return;
    const checking = !s.checking;
    setChecking(s, checking);
    if (checking) void inAllFrames(s.tabId, 'check').catch((error) => status(errorText(error), 'err'));
  });
  button('rec-undo').addEventListener('click', () => {
    const s = current;
    if (!s || s.stopped) return;
    s.recording.events.pop();
    render(s);
  });
  button('rec-save').addEventListener('click', () => {
    const s = current;
    if (!s?.result) return;
    const name = $<HTMLInputElement>('rec-name').value.trim();
    button('rec-save').disabled = true;
    (async (): Promise<void> => {
      if (!name) throw new Error('Give it a name first.');
      const result = s.result as PageRecordedScript;
      const yaml = scriptYaml({ ...result.draft, name }, s.recording.startedAt);
      const root = GROUPS.find((g) => g.key === s.group)?.folder ?? '';
      const path = `${root}${cleanFolder($<HTMLInputElement>('rec-dir').value)}${fileSlug(name)}.yaml`;
      if (deps.existingPaths().includes(path)) throw new Error(`${path} already exists. Pick another name.`);
      await deps.saveScript(path, yaml);
      await cancelRecording();
    })()
      .catch((error) => status(errorText(error), 'err'))
      .finally(() => {
        button('rec-save').disabled = false;
      });
  });
  button('rec-ai').addEventListener('click', () => {
    const s = current;
    if (!s?.result) return;
    const name = $<HTMLInputElement>('rec-name').value.trim();
    const request = aiRequest(s, s.result, name);
    const shown = `Tidy up my recording (${s.result.steps} steps)${name ? `: "${name}"` : ''}.`;
    const { group } = s;
    void cancelRecording().then(() => deps.tidyWithAi(group, request, shown));
  });
  button('rec-discard').addEventListener('click', () => {
    void cancelRecording().then(() => deps.close());
  });
  button('rec-cancel').addEventListener('click', () => {
    void cancelRecording().then(() => deps.close());
  });
}
