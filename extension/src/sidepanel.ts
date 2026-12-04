import { parseTest, TestFileError } from '../../src/engine/loader.js';
import { isProduction, runTests, type RunEvent } from '../../src/engine/runner.js';
import type { OrgClient, OrgInfo, StepResult } from '../../src/engine/types.js';
import { findSession, orgClient, type OrgSession } from './org.js';
import { tabSession } from './tab-transport.js';

const orgBox = document.getElementById('org') as HTMLDivElement;
const logBox = document.getElementById('log') as HTMLDivElement;
const yamlBox = document.getElementById('yaml') as HTMLTextAreaElement;
const checkButton = document.getElementById('check') as HTMLButtonElement;
const runButton = document.getElementById('run') as HTMLButtonElement;
const buttons = [checkButton, runButton];

const STORAGE_KEY = 'scriptYaml';

const EXAMPLE = `name: New account through the UI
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

type Tone = 'ok' | 'err' | 'dim' | '';

function log(message: string, tone: Tone = ''): void {
  const line = document.createElement('div');
  line.textContent = message;
  if (tone) line.className = tone;
  logBox.append(line);
  line.scrollIntoView({ block: 'nearest' });
}

async function connect(): Promise<{ tab: chrome.tabs.Tab; session: OrgSession; client: OrgClient; org: OrgInfo }> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) throw new Error('No active tab.');
  const session = await findSession(tab.url);
  const client = orgClient(session);
  const org = await client.getOrgInfo();
  const prod = isProduction(org);
  orgBox.className = prod ? 'prod' : '';
  const kind = prod ? 'PRODUCTION' : org.isSandbox ? 'sandbox' : org.organizationType;
  orgBox.textContent = `${org.name} (${org.orgId}) - ${kind}\n${org.username ?? 'unknown user'}`;
  return { tab, session, client, org };
}

async function guarded(action: () => Promise<void>): Promise<void> {
  for (const b of buttons) b.disabled = true;
  try {
    await action();
  } catch (error) {
    log(error instanceof Error ? error.message : String(error), 'err');
  } finally {
    for (const b of buttons) b.disabled = false;
  }
}

function stepLine(step: StepResult): { text: string; tone: Tone } {
  const mark = step.status === 'passed' ? '✓' : step.status === 'failed' ? '✗' : '-';
  const name = step.name ? `${step.name} (${step.type})` : step.type;
  const detail = step.detail ? `  ${step.detail}` : '';
  const error = step.error ? `\n    ${step.error}` : '';
  const tone: Tone = step.status === 'passed' ? 'ok' : step.status === 'failed' ? 'err' : 'dim';
  return { text: `${mark} ${step.index}. ${name}${detail}${error}`, tone };
}

function onEvent(event: RunEvent): void {
  if (event.type === 'test:start') log(`▶ ${event.test.name}`);
  if (event.type === 'step:end') {
    const { text, tone } = stepLine(event.step);
    log(text, tone);
  }
  if (event.type === 'test:end') {
    const { result } = event;
    if (result.error) log(result.error, 'err');
    for (const d of result.cleanup.deleted) log(`  cleaned up ${d.sobject} ${d.id}`, 'dim');
    for (const e of result.cleanup.errors) log(`  could not clean up ${e.sobject} ${e.id}: ${e.error}`, 'err');
    const seconds = (result.durationMs / 1000).toFixed(1);
    log(
      result.status === 'passed' ? `Passed in ${seconds}s` : `Failed after ${seconds}s`,
      result.status === 'passed' ? 'ok' : 'err'
    );
  }
}

checkButton.addEventListener('click', () =>
  guarded(async () => {
    const { org } = await connect();
    log(`Connected to ${org.name} as ${org.username ?? 'unknown user'}.`, 'ok');
  })
);

runButton.addEventListener('click', () =>
  guarded(async () => {
    logBox.replaceChildren();
    let test;
    try {
      test = parseTest(yamlBox.value, 'script');
    } catch (error) {
      if (error instanceof TestFileError)
        throw new Error(`The script is not valid:\n${error.issues.map((i) => `  - ${i}`).join('\n')}`);
      throw error;
    }
    const { tab, session, client, org } = await connect();
    if (isProduction(org)) {
      // Running in production needs a plan and a typed confirmation - coming with saved scripts (E3).
      throw new Error('This org is production. Running scripts in production is not enabled yet.');
    }
    await runTests([test], client, {
      onEvent,
      browser: async () => tabSession(tab.id as number, session.uiOrigin),
    });
  })
);

// Keep the script between panel openings.
void chrome.storage.local.get(STORAGE_KEY).then((stored) => {
  yamlBox.value = typeof stored[STORAGE_KEY] === 'string' ? (stored[STORAGE_KEY] as string) : EXAMPLE;
});
yamlBox.addEventListener('input', () => void chrome.storage.local.set({ [STORAGE_KEY]: yamlBox.value }));
