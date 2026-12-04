import { parseTest, TestFileError } from '../../src/engine/loader.js';
import { isProduction, runTests, type RunEvent } from '../../src/engine/runner.js';
import type { OrgClient, OrgInfo, StepResult, TestDefinition } from '../../src/engine/types.js';
import { GitHubRepo, NEW_REPO_URL, newTokenUrl, parseRepo, type RepoInfo, type ScriptFile } from './github.js';
import { findSession, orgClient, type OrgSession } from './org.js';
import { displayName, groupOf, GROUPS, STARTER_FILES } from './repo-setup.js';
import { clearSettings, loadSettings, saveSettings, type Settings } from './settings.js';
import { tabSession } from './tab-transport.js';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

// Setup view
const setupView = $<HTMLElement>('setup');
const repoInput = $<HTMLInputElement>('repo');
const tokenInput = $<HTMLInputElement>('token');
const connectButton = $<HTMLButtonElement>('connect');
const cancelSetupButton = $<HTMLButtonElement>('cancel-setup');
const disconnectButton = $<HTMLButtonElement>('disconnect');
const setupLog = $<HTMLDivElement>('setup-log');

// Main view
const mainView = $<HTMLElement>('main');
const orgBox = $<HTMLDivElement>('org');
const repoName = $<HTMLSpanElement>('repo-name');
const scriptsBox = $<HTMLDivElement>('scripts');
const selectedBox = $<HTMLDivElement>('selected');
const logBox = $<HTMLDivElement>('log');
const yamlBox = $<HTMLTextAreaElement>('yaml');
const runSelectedButton = $<HTMLButtonElement>('run-selected');
const runScratchButton = $<HTMLButtonElement>('run-scratch');
const busyButtons = [
  connectButton,
  $<HTMLButtonElement>('check'),
  runSelectedButton,
  runScratchButton,
  $<HTMLButtonElement>('refresh'),
];

const SCRATCH_KEY = 'scriptYaml';
const SCRATCH_EXAMPLE = STARTER_FILES.find((f) => f.path.startsWith('tests/'))?.content ?? '';

type Tone = 'ok' | 'err' | 'dim' | '';

let settings: Settings | undefined;
let repo: GitHubRepo | undefined;
let repoInfo: RepoInfo | undefined;
let selected: { file: ScriptFile; text: string } | undefined;

function write(box: HTMLElement, message: string, tone: Tone = ''): void {
  const line = document.createElement('div');
  line.textContent = message;
  if (tone) line.className = tone;
  box.append(line);
  line.scrollIntoView({ block: 'nearest' });
}
const log = (message: string, tone: Tone = ''): void => write(logBox, message, tone);

async function guarded(box: HTMLElement, action: () => Promise<void>): Promise<void> {
  for (const b of busyButtons) b.disabled = true;
  try {
    await action();
  } catch (error) {
    write(box, error instanceof Error ? error.message : String(error), 'err');
  } finally {
    for (const b of busyButtons) b.disabled = false;
  }
}

// ---- Views -----------------------------------------------------------------------------------

function showSetup(editing: boolean): void {
  mainView.hidden = true;
  setupView.hidden = false;
  setupLog.replaceChildren();
  repoInput.value = settings?.repo ?? '';
  tokenInput.value = '';
  tokenInput.placeholder = editing && settings ? 'Saved - leave blank to keep it' : 'github_pat_...';
  cancelSetupButton.hidden = !editing;
  disconnectButton.hidden = !editing;
}

async function showMain(): Promise<void> {
  setupView.hidden = true;
  mainView.hidden = false;
  await loadScripts();
}

// ---- Setup -------------------------------------------------------------------------------------

$<HTMLButtonElement>('open-new-repo').addEventListener('click', () => void chrome.tabs.create({ url: NEW_REPO_URL }));
$<HTMLButtonElement>('open-new-token').addEventListener('click', () => {
  void chrome.tabs.create({ url: newTokenUrl(parseRepo(repoInput.value)?.owner) });
});
cancelSetupButton.addEventListener('click', () => void showMain());
disconnectButton.addEventListener('click', () =>
  guarded(setupLog, async () => {
    await clearSettings();
    settings = undefined;
    showSetup(false);
    write(setupLog, 'Disconnected. The token was removed from this browser.', 'ok');
  })
);

connectButton.addEventListener('click', () =>
  guarded(setupLog, async () => {
    setupLog.replaceChildren();
    const ref = parseRepo(repoInput.value);
    if (!ref) throw new Error('Enter the repo as owner/name, or paste its GitHub URL.');
    const token =
      tokenInput.value.trim() || (settings?.repo === `${ref.owner}/${ref.name}` ? settings.githubToken : '');
    if (!token) throw new Error('Paste the token from step 2.');

    write(setupLog, `Checking ${ref.owner}/${ref.name}...`);
    const candidate = new GitHubRepo(token, ref);
    const info = await candidate.info();
    if (!info.canWrite)
      throw new Error('The token can read this repo but not save to it. Give it "Contents: Read and write".');
    if (!info.private)
      write(
        setupLog,
        'Note: this repo is public. Scripts can name your orgs and fields - a private repo is safer.',
        'err'
      );

    if (info.empty) {
      write(setupLog, 'The repo is empty - adding the folders, a README and an example test...');
      for (const file of STARTER_FILES) {
        // eslint-disable-next-line no-await-in-loop
        await candidate.writeFile(file.path, file.content, `ForceClaw Steps: add ${file.path}`);
        write(setupLog, `  added ${file.path}`, 'dim');
      }
    }
    settings = { repo: `${ref.owner}/${ref.name}`, githubToken: token };
    await saveSettings(settings);
    write(setupLog, 'Connected.', 'ok');
    await showMain();
  })
);

// ---- Scripts -----------------------------------------------------------------------------------

async function loadScripts(): Promise<void> {
  if (!settings) return;
  const ref = parseRepo(settings.repo);
  if (!ref) return showSetup(true);
  repo = new GitHubRepo(settings.githubToken, ref);
  repoName.textContent = settings.repo;
  scriptsBox.replaceChildren();
  selectedBox.hidden = true;
  selected = undefined;
  await guarded(logBox, async () => {
    repoInfo = await (repo as GitHubRepo).info();
    repoName.textContent = `${settings?.repo ?? ''} (${repoInfo.defaultBranch})`;
    renderScripts(await (repo as GitHubRepo).listScripts(repoInfo.defaultBranch));
  });
}

function renderScripts(files: ScriptFile[]): void {
  scriptsBox.replaceChildren();
  if (files.length === 0) {
    write(scriptsBox, 'No scripts yet. Add YAML files under tests/, tasks/deploy/ or tasks/refresh/.', 'dim');
    return;
  }
  const groups = [...GROUPS.map((g) => g.key), 'other'];
  for (const key of groups) {
    const inGroup = files.filter((f) => groupOf(f.path).key === key);
    if (inGroup.length === 0) continue;
    const section = document.createElement('div');
    section.className = 'group';
    const heading = document.createElement('h3');
    heading.textContent = groupOf(inGroup[0].path).title;
    section.append(heading);
    for (const file of inGroup) {
      const button = document.createElement('button');
      button.className = 'script';
      button.textContent = displayName(file.path);
      button.title = file.path;
      button.addEventListener('click', () => void selectScript(file, button));
      section.append(button);
    }
    scriptsBox.append(section);
  }
}

async function selectScript(file: ScriptFile, button: HTMLButtonElement): Promise<void> {
  for (const b of Array.from(scriptsBox.querySelectorAll('.script'))) b.classList.remove('selected');
  button.classList.add('selected');
  await guarded(logBox, async () => {
    if (!repo || !repoInfo) return;
    const text = await repo.readFile(file.path, repoInfo.defaultBranch);
    selected = { file, text };
    selectedBox.hidden = false;
    $('sel-path').textContent = file.path;
    $('sel-yaml').textContent = text;
    try {
      const test = parseTest(text, file.path);
      $('sel-title').textContent = test.name;
      $('sel-desc').textContent = test.description ?? `${test.steps.length} steps`;
      runSelectedButton.disabled = false;
    } catch (error) {
      $('sel-title').textContent = displayName(file.path);
      $('sel-desc').textContent = describeParseError(error);
      runSelectedButton.disabled = true;
    }
  });
}

// ---- Running -----------------------------------------------------------------------------------

function describeParseError(error: unknown): string {
  if (error instanceof TestFileError)
    return `This script is not valid:\n${error.issues.map((i) => `  - ${i}`).join('\n')}`;
  return error instanceof Error ? error.message : String(error);
}

async function connectOrg(): Promise<{ tab: chrome.tabs.Tab; session: OrgSession; client: OrgClient; org: OrgInfo }> {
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

async function run(text: string, file: string): Promise<void> {
  logBox.replaceChildren();
  let test: TestDefinition;
  try {
    test = parseTest(text, file);
  } catch (error) {
    throw new Error(describeParseError(error));
  }
  const { tab, session, client, org } = await connectOrg();
  if (isProduction(org)) {
    // Running in production needs a plan and a typed confirmation - coming next (E3).
    throw new Error('This org is production. Running scripts in production is not enabled yet.');
  }
  await runTests([test], client, { onEvent, browser: async () => tabSession(tab.id as number, session.uiOrigin) });
}

$<HTMLButtonElement>('check').addEventListener('click', () =>
  guarded(logBox, async () => {
    const { org } = await connectOrg();
    log(`Connected to ${org.name} as ${org.username ?? 'unknown user'}.`, 'ok');
  })
);
$<HTMLButtonElement>('refresh').addEventListener('click', () => void loadScripts());
$<HTMLButtonElement>('settings').addEventListener('click', () => showSetup(true));
runSelectedButton.addEventListener('click', () =>
  guarded(logBox, async () => {
    if (selected) await run(selected.text, selected.file.path);
  })
);
runScratchButton.addEventListener('click', () => guarded(logBox, () => run(yamlBox.value, 'pasted script')));

// ---- Start ---------------------------------------------------------------------------------------

void chrome.storage.local.get(SCRATCH_KEY).then((stored) => {
  yamlBox.value = typeof stored[SCRATCH_KEY] === 'string' ? (stored[SCRATCH_KEY] as string) : SCRATCH_EXAMPLE;
});
yamlBox.addEventListener('input', () => void chrome.storage.local.set({ [SCRATCH_KEY]: yamlBox.value }));

void loadSettings().then((loaded) => {
  settings = loaded;
  if (settings) void showMain();
  else showSetup(false);
});
