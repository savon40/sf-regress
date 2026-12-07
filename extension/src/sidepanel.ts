import { describeStep } from '../../src/engine/describe.js';
import { parseTest, TestFileError } from '../../src/engine/loader.js';
import { isProduction, runTests, type RunEvent } from '../../src/engine/runner.js';
import type { OrgClient, OrgInfo, StepResult, TestDefinition } from '../../src/engine/types.js';
import { AI_ACCESS_REFUSED, allowAi } from './ai-access.js';
import { closeConversation, initCreate, openCreate, openCreateWith } from './create.js';
import { cancelRecording, initRecord, startRecording } from './record.js';
import { $, append, button, errorText, fileSlug, fillList, type Tone } from './dom.js';
import { splitPath } from './script-name.js';
import {
  cleanFolder,
  countFiles,
  fillFolderOptions,
  folderLabel,
  folderOf,
  folderTree,
  type FolderTree,
} from './folders.js';
import { GitHubRepo, NEW_REPO_URL, newTokenUrl, parseRepo, type RepoInfo, type ScriptFile } from './github.js';
import { addRun, clearHistory, downloadHistory, loadHistory, type LogLine } from './history.js';
import { findSession, orgClient, type OrgSession } from './org.js';
import {
  displayName,
  groupOf,
  GROUPS,
  STARTER_FILES,
  TEAM_NOTES,
  TEAM_NOTES_TEMPLATE,
  TEMPLATES,
} from './repo-setup.js';
import { clearSettings, loadSettings, saveSettings, type Settings } from './settings.js';
import { tabSession } from './tab-transport.js';

type Tab = 'tests' | 'deploy' | 'refresh' | 'history';

const TAB_BLURBS: Record<Exclude<Tab, 'history'>, string> = {
  tests: 'Regression tests check the org. Records they create are deleted after each run.',
  deploy: 'Deployment tasks are manual deployment steps: run them in QA, then UAT, then Prod. Their changes are kept.',
  refresh: 'Sandbox refresh tasks fix up a sandbox after a refresh. Their changes are kept.',
};

// Buttons disabled while something runs. (The production confirmation's buttons stay enabled.)
const busyButtons = [
  'connect',
  'ai-key-save',
  'check',
  'refresh',
  'new-script',
  'record-script',
  'run-selected',
  'ai-selected',
  'edit-selected',
  'delete-selected',
  'delete-yes',
  'editor-save',
  'editor-try',
].map(button);

let settings: Settings | undefined;
let repo: GitHubRepo | undefined;
let repoInfo: RepoInfo | undefined;
let files: ScriptFile[] = [];
let activeTab: Tab = 'tests';
let selected: { file: ScriptFile; text: string } | undefined;
let editing: { group: string; file?: ScriptFile } | undefined;
/** Lines of the run in progress, for history. */
let runLines: LogLine[] | undefined;

function write(box: HTMLElement, message: string, tone: Tone = ''): void {
  append(box, message, tone);
  if (box === $('log')) runLines?.push({ text: message, tone });
}
const log = (message: string, tone: Tone = ''): void => write($('log'), message, tone);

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

function describeParseError(error: unknown): string {
  if (error instanceof TestFileError)
    return `This script is not valid:\n${error.issues.map((i) => `  - ${i}`).join('\n')}`;
  return error instanceof Error ? error.message : String(error);
}

// ---- Setup ---------------------------------------------------------------------------------------

function showSetup(editingSettings: boolean): void {
  $('main').hidden = true;
  $('setup').hidden = false;
  $('setup-log').replaceChildren();
  $<HTMLInputElement>('repo').value = settings?.repo ?? '';
  const token = $<HTMLInputElement>('token');
  token.value = '';
  token.placeholder = editingSettings && settings ? 'Saved - leave blank to keep it' : 'github_pat_...';
  const aiKey = $<HTMLInputElement>('setup-anthropic-key');
  aiKey.value = '';
  aiKey.placeholder = settings?.anthropicKey ? 'Saved - leave blank to keep it' : 'sk-ant-... (optional)';
  button('forget-anthropic-key').hidden = !settings?.anthropicKey;
  button('cancel-setup').hidden = !editingSettings;
  button('disconnect').hidden = !editingSettings;
}

async function showMain(): Promise<void> {
  $('setup').hidden = true;
  $('main').hidden = false;
  showAiSetup();
  await loadScripts();
}

button('open-new-repo').addEventListener('click', () => void chrome.tabs.create({ url: NEW_REPO_URL }));
button('open-new-token').addEventListener('click', () => {
  void chrome.tabs.create({ url: newTokenUrl(parseRepo($<HTMLInputElement>('repo').value)?.owner) });
});
const ANTHROPIC_KEYS_URL = 'https://console.anthropic.com/settings/keys';
for (const id of ['open-anthropic-keys-setup', 'open-anthropic-keys']) {
  button(id).addEventListener('click', () => void chrome.tabs.create({ url: ANTHROPIC_KEYS_URL }));
}

/** The one-time AI setup card shows until a key is saved. */
function showAiSetup(): void {
  $('ai-setup').hidden = Boolean(settings?.anthropicKey);
  $<HTMLInputElement>('ai-key').value = '';
  $('ai-key-log').replaceChildren();
}

button('ai-key-save').addEventListener('click', () =>
  guarded($('ai-key-log'), async () => {
    const key = $<HTMLInputElement>('ai-key').value.trim();
    if (!key) throw new Error('Paste the key first.');
    if (!settings) throw new Error('Connect a repo first.');
    const allowed = await allowAi();
    settings = { ...settings, anthropicKey: key };
    await saveSettings(settings);
    showAiSetup();
    log('Anthropic key saved. "+ New" now writes scripts from your description.', 'ok');
    if (!allowed) log(AI_ACCESS_REFUSED, 'err');
  })
);
button('cancel-setup').addEventListener('click', () => void showMain());
button('disconnect').addEventListener('click', () =>
  guarded($('setup-log'), async () => {
    await clearSettings();
    settings = undefined;
    showSetup(false);
    write($('setup-log'), 'Disconnected. The token was removed from this browser.', 'ok');
  })
);

button('forget-anthropic-key').addEventListener('click', () =>
  guarded($('setup-log'), async () => {
    if (!settings) return;
    settings = { repo: settings.repo, githubToken: settings.githubToken };
    await saveSettings(settings);
    showSetup(true);
    write($('setup-log'), 'The Anthropic key was removed from this browser.', 'ok');
  })
);

button('connect').addEventListener('click', () =>
  guarded($('setup-log'), async () => {
    const out = $('setup-log');
    out.replaceChildren();
    // Ask for the Anthropic permission now, while Chrome still counts this as a click.
    const aiAllowed = $<HTMLInputElement>('setup-anthropic-key').value.trim() ? allowAi() : Promise.resolve(true);
    const ref = parseRepo($<HTMLInputElement>('repo').value);
    if (!ref) throw new Error('Enter the repo as owner/name, or paste its GitHub URL.');
    const typed = $<HTMLInputElement>('token').value.trim();
    const token = typed || (settings?.repo === `${ref.owner}/${ref.name}` ? settings.githubToken : '');
    if (!token) throw new Error('Paste the token from step 2.');

    write(out, `Checking ${ref.owner}/${ref.name}...`);
    const candidate = new GitHubRepo(token, ref);
    const info = await candidate.info();
    if (!info.canWrite)
      throw new Error('The token can read this repo but not save to it. Give it "Contents: Read and write".');
    if (!info.private)
      write(out, 'Note: this repo is public. Scripts can name your orgs and fields - a private repo is safer.', 'err');
    if (info.empty) {
      write(out, 'The repo is empty - adding the folders, a README and an example test...');
      for (const file of STARTER_FILES) {
        // eslint-disable-next-line no-await-in-loop
        await candidate.writeFile(file.path, file.content, `ForceClaw Steps: add ${file.path}`);
        write(out, `  added ${file.path}`, 'dim');
      }
    }
    const anthropicKey = $<HTMLInputElement>('setup-anthropic-key').value.trim() || settings?.anthropicKey;
    settings = { repo: `${ref.owner}/${ref.name}`, githubToken: token, ...(anthropicKey ? { anthropicKey } : {}) };
    await saveSettings(settings);
    write(out, 'Connected.', 'ok');
    if (!(await aiAllowed)) write(out, AI_ACCESS_REFUSED, 'err');
    await showMain();
  })
);

// ---- Tabs and script list ----------------------------------------------------------------------

async function loadScripts(selectPath?: string): Promise<void> {
  if (!settings) return;
  const ref = parseRepo(settings.repo);
  if (!ref) return showSetup(true);
  repo = new GitHubRepo(settings.githubToken, ref);
  $('repo-name').textContent = settings.repo;
  await guarded($('log'), async () => {
    repoInfo = await (repo as GitHubRepo).info();
    $('repo-name').textContent = `${settings?.repo ?? ''} (${repoInfo.defaultBranch})`;
    files = await (repo as GitHubRepo).listScripts(repoInfo.defaultBranch);
  });
  await setTab(activeTab, selectPath);
}

async function setTab(tab: Tab, selectPath?: string): Promise<void> {
  activeTab = tab;
  for (const t of Array.from(document.querySelectorAll<HTMLButtonElement>('#tabs .tab'))) {
    t.classList.toggle('active', t.dataset.tab === tab);
  }
  closeEditor();
  closeConversation();
  void cancelRecording();
  $('history-view').hidden = tab !== 'history';
  $('list-view').hidden = tab === 'history';
  if (tab === 'history') return renderHistory();

  $('tab-blurb').textContent = TAB_BLURBS[tab];
  clearSelection();
  const box = $('scripts');
  box.replaceChildren();
  const inTab = files.filter((f) => groupOf(f.path).key === tab);
  const root = GROUPS.find((g) => g.key === tab)?.folder ?? '';
  if (inTab.length === 0) {
    write(box, `Nothing here yet. Click "+ New", or add YAML files to ${root} in the repo.`, 'dim');
  }
  if (selectPath) openFoldersOf(selectPath);
  renderTree(box, folderTree(inTab, root), root);
  const toSelect = selectPath ? inTab.find((f) => f.path === selectPath) : undefined;
  if (toSelect) await selectScript(toSelect);
}

for (const t of Array.from(document.querySelectorAll<HTMLButtonElement>('#tabs .tab'))) {
  t.addEventListener('click', () => void setTab(t.dataset.tab as Tab));
}

/** Folders the person has open in the list (full paths ending in "/"), kept across refreshes. */
const openFolders = new Set<string>();

function openFoldersOf(path: string): void {
  const parts = path.split('/');
  for (let i = 1; i < parts.length; i++) openFolders.add(`${parts.slice(0, i).join('/')}/`);
}

/** Folders first (collapsible, with a count), then the scripts at this level. */
function renderTree(box: HTMLElement, tree: FolderTree, dir: string): void {
  const names = [...tree.folders.keys()].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
  for (const name of names) {
    const child = tree.folders.get(name) as FolderTree;
    const path = `${dir}${name}/`;
    const details = document.createElement('details');
    details.className = 'folder';
    details.open = openFolders.has(path);
    details.addEventListener('toggle', () => {
      if (details.open) openFolders.add(path);
      else openFolders.delete(path);
    });
    const summary = document.createElement('summary');
    summary.textContent = name;
    const count = document.createElement('span');
    count.className = 'count';
    count.textContent = String(countFiles(child));
    summary.append(count);
    const body = document.createElement('div');
    body.className = 'folder-body';
    renderTree(body, child, path);
    details.append(summary, body);
    box.append(details);
  }
  for (const file of tree.files) {
    const item = document.createElement('button');
    item.className = 'script';
    item.textContent = splitPath(file.path).stem;
    item.title = file.path;
    item.dataset.path = file.path;
    item.addEventListener('click', () => void selectScript(file));
    box.append(item);
  }
}

/** Where a new script goes by default: the folder of the script selected in this tab. */
function defaultFolder(): string {
  const root = GROUPS.find((g) => g.key === activeTab)?.folder ?? '';
  return selected && groupOf(selected.file.path).key === activeTab ? folderOf(selected.file.path, root) : '';
}

function clearSelection(): void {
  selected = undefined;
  $('selected').hidden = true;
  $('delete-confirm').hidden = true;
}

async function selectScript(file: ScriptFile): Promise<void> {
  for (const item of Array.from(document.querySelectorAll<HTMLElement>('#scripts .script'))) {
    item.classList.toggle('selected', item.dataset.path === file.path);
  }
  await guarded($('log'), async () => {
    if (!repo || !repoInfo) return;
    const text = await repo.readFile(file.path, repoInfo.defaultBranch);
    selected = { file, text };
    $('selected').hidden = false;
    $('delete-confirm').hidden = true;
    $('sel-path').textContent = file.path;
    $('sel-yaml').textContent = text;
    try {
      const test = parseTest(text, file.path);
      $('sel-title').textContent = test.name;
      const kind =
        test.kind === 'task' ? 'Task - changes are kept.' : 'Test - records it creates are deleted after the run.';
      $('sel-desc').textContent = [test.description, kind].filter(Boolean).join('\n');
      fillList($('sel-steps'), test.steps.map(describeStep));
      button('run-selected').hidden = false;
    } catch (error) {
      $('sel-title').textContent = displayName(file.path);
      $('sel-desc').textContent = describeParseError(error);
      fillList($('sel-steps'), []);
      button('run-selected').hidden = true;
    }
  });
}

// ---- Editing -------------------------------------------------------------------------------------

/**
 * Commits a script. `replacing` is the file it replaces: at the same path an update (refused if it
 * changed on GitHub since), at another path a rename - the new file is written, then the old one
 * deleted.
 */
async function writeScript(path: string, text: string, replacing?: ScriptFile): Promise<void> {
  if (!repo || !repoInfo) throw new Error('No repo connected.');
  const branch = repoInfo.defaultBranch;
  if (!replacing || replacing.path === path) {
    await repo.writeFile(
      path,
      text,
      `${replacing ? 'Update' : 'Add'} ${path} (ForceClaw Steps)`,
      branch,
      replacing?.sha
    );
    return;
  }
  if (files.some((f) => f.path === path)) throw new Error(`${path} already exists. Pick another name.`);
  await repo.writeFile(path, text, `Rename ${replacing.path} to ${path} (ForceClaw Steps)`, branch);
  try {
    await repo.deleteFile(
      replacing.path,
      replacing.sha,
      `Rename ${replacing.path} to ${path} (ForceClaw Steps)`,
      branch
    );
  } catch (error) {
    await loadScripts(path);
    throw new Error(
      `Saved ${path}, but couldn't delete the old ${replacing.path} (${errorText(error)}). Delete it from the list.`
    );
  }
}

function openEditor(group: string, file?: ScriptFile, text?: string): void {
  editing = { group, file };
  $('list-view').hidden = true;
  $('create').hidden = true;
  $('editor').hidden = false;
  $('editor-log').replaceChildren();
  const folder = GROUPS.find((g) => g.key === group)?.folder ?? '';
  $('editor-title').textContent = file ? `Edit ${file.path}` : `New ${group === 'tests' ? 'test' : 'task'}`;
  $<HTMLInputElement>('editor-name').value = file ? splitPath(file.path).stem : '';
  $<HTMLInputElement>('editor-dir').value = folderLabel(file ? folderOf(file.path, folder) : defaultFolder());
  fillFolderOptions(files, folder);
  $('editor-folder').textContent = `Saved in ${folder || 'the repo'}<folder>/<file name>.yaml`;
  $<HTMLTextAreaElement>('editor-text').value = text ?? TEMPLATES[group] ?? '';
}

function closeEditor(): void {
  editing = undefined;
  $('editor').hidden = true;
  if (activeTab !== 'history') $('list-view').hidden = false;
}

function showList(): void {
  closeEditor();
  closeConversation();
  void cancelRecording();
  if (activeTab !== 'history') $('list-view').hidden = false;
}

function openConversation(group: string, existing?: { file: ScriptFile; text: string }): void {
  closeEditor();
  $('list-view').hidden = true;
  openCreate(group, existing);
}

button('new-script').addEventListener('click', () => openConversation(activeTab));
button('record-script').addEventListener('click', () =>
  guarded($('log'), async () => {
    closeEditor();
    closeConversation();
    $('list-view').hidden = true;
    try {
      await startRecording(activeTab);
    } catch (error) {
      $('list-view').hidden = false;
      throw error;
    }
  })
);
button('ai-selected').addEventListener('click', () => {
  if (selected) openConversation(groupOf(selected.file.path).key, selected);
});
button('edit-selected').addEventListener('click', () => {
  if (selected) openEditor(groupOf(selected.file.path).key, selected.file, selected.text);
});
button('editor-cancel').addEventListener('click', () => closeEditor());

button('editor-save').addEventListener('click', () =>
  guarded($('editor-log'), async () => {
    if (!editing || !repo || !repoInfo) return;
    const out = $('editor-log');
    out.replaceChildren();
    const text = $<HTMLTextAreaElement>('editor-text').value;
    const group = GROUPS.find((g) => g.key === editing?.group);
    const slug = fileSlug($<HTMLInputElement>('editor-name').value);
    if (!slug) throw new Error('Give the file a name.');
    const dir = `${group?.folder ?? ''}${cleanFolder($<HTMLInputElement>('editor-dir').value)}`;
    const path = `${dir}${slug}.yaml`;
    if (path !== editing.file?.path && files.some((f) => f.path === path)) {
      throw new Error(`${path} already exists. Pick another name.`);
    }
    let test: TestDefinition;
    try {
      test = parseTest(text, path);
    } catch (error) {
      throw new Error(describeParseError(error));
    }
    const isTaskFolder = group?.key !== 'tests';
    if (isTaskFolder && test.kind !== 'task') {
      write(
        out,
        'Note: this is in a task folder but has no "kind: task", so records it creates will be deleted after each run.',
        'err'
      );
    }
    await writeScript(path, text, editing.file);
    write(out, `Saved ${path}.`, 'ok');
    closeEditor();
    log(`Saved ${path} to ${settings?.repo ?? 'the repo'}.`, 'ok');
    await loadScripts(path);
  })
);

button('editor-try').addEventListener('click', () =>
  guarded($('log'), () => run($<HTMLTextAreaElement>('editor-text').value, editing?.file?.path ?? 'unsaved script'))
);

// ---- Deleting --------------------------------------------------------------------------------------

button('delete-selected').addEventListener('click', () => {
  if (!selected) return;
  $('delete-path').textContent = selected.file.path;
  $('delete-confirm').hidden = false;
});
button('delete-no').addEventListener('click', () => {
  $('delete-confirm').hidden = true;
});
button('delete-yes').addEventListener('click', () =>
  guarded($('log'), async () => {
    if (!selected || !repo || !repoInfo) return;
    const { path, sha } = selected.file;
    await repo.deleteFile(path, sha, `Delete ${path} (ForceClaw Steps)`, repoInfo.defaultBranch);
    log(`Deleted ${path} from ${settings?.repo ?? 'the repo'}.`, 'ok');
    await loadScripts();
  })
);

// ---- Running ---------------------------------------------------------------------------------------

async function connectOrg(): Promise<{ tab: chrome.tabs.Tab; session: OrgSession; client: OrgClient; org: OrgInfo }> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) throw new Error('No active tab.');
  const session = await findSession(tab.url);
  const client = orgClient(session);
  const org = await client.getOrgInfo();
  const prod = isProduction(org);
  const box = $('org');
  box.className = prod ? 'prod' : '';
  const kind = prod ? 'PRODUCTION' : org.isSandbox ? 'sandbox' : org.organizationType;
  box.textContent = `${org.name} (${org.orgId}) - ${kind}\n${org.username ?? 'unknown user'}`;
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
    const passed = result.status === 'passed';
    log(passed ? `Passed in ${seconds}s` : `Failed after ${seconds}s`, passed ? 'ok' : 'err');
  }
}

/** Shows the plan and waits for the user to type the org name. Resolves false on Cancel. */
function confirmProduction(test: TestDefinition, org: OrgInfo): Promise<boolean> {
  const panel = $('prod-confirm');
  const typed = $<HTMLInputElement>('prod-typed');
  const yes = button('prod-yes');
  const no = button('prod-no');
  $('prod-script').textContent = test.name;
  $('prod-org').textContent = org.name;
  fillList($('prod-plan'), test.steps.map(describeStep));
  typed.value = '';
  yes.disabled = true;
  panel.hidden = false;
  panel.scrollIntoView({ block: 'start' });
  typed.focus();
  return new Promise((resolve) => {
    const finish = (ok: boolean): void => {
      panel.hidden = true;
      typed.oninput = null;
      yes.onclick = null;
      no.onclick = null;
      resolve(ok);
    };
    typed.oninput = (): void => {
      yes.disabled = typed.value.trim() !== org.name.trim();
    };
    yes.onclick = (): void => finish(true);
    no.onclick = (): void => finish(false);
  });
}

async function run(text: string, path: string): Promise<void> {
  $('log').replaceChildren();
  let test: TestDefinition;
  try {
    test = parseTest(text, path);
  } catch (error) {
    throw new Error(describeParseError(error));
  }
  const { tab, session, client, org } = await connectOrg();
  const production = isProduction(org);
  if (production) {
    if (test.kind === 'test' && !test.allowProduction) {
      throw new Error(
        'This org is production. Regression tests only run there if the test says "allowProduction: true".'
      );
    }
    if (!(await confirmProduction(test, org))) {
      log('Cancelled - nothing was run.', 'dim');
      return;
    }
  }

  runLines = [];
  try {
    const summary = await runTests([test], client, {
      onEvent,
      allowProduction: production,
      browser: async () => tabSession(tab.id as number, session.uiOrigin),
    });
    await addRun({
      at: new Date().toISOString(),
      script: test.name,
      path,
      kind: test.kind,
      org: org.name,
      orgId: org.orgId,
      production,
      user: org.username,
      status: summary.failed > 0 ? 'failed' : 'passed',
      lines: runLines,
    });
  } finally {
    runLines = undefined;
  }
}

button('check').addEventListener('click', () =>
  guarded($('log'), async () => {
    const { org } = await connectOrg();
    log(`Connected to ${org.name} as ${org.username ?? 'unknown user'}.`, 'ok');
  })
);
button('refresh').addEventListener('click', () => void loadScripts(selected?.file.path));
button('settings').addEventListener('click', () => showSetup(true));
button('run-selected').addEventListener('click', () =>
  guarded($('log'), async () => {
    if (selected) await run(selected.text, selected.file.path);
  })
);

// ---- History ---------------------------------------------------------------------------------------

async function renderHistory(): Promise<void> {
  const box = $('history');
  box.replaceChildren();
  const runs = await loadHistory();
  if (runs.length === 0) write(box, 'No runs yet. Runs from this browser show up here.', 'dim');
  for (const r of runs) {
    const item = document.createElement('details');
    item.className = 'run';
    const summary = document.createElement('summary');
    const when = new Date(r.at).toLocaleString();
    summary.textContent = `${r.status === 'passed' ? '✓' : '✗'} ${r.script} - ${r.org}${
      r.production ? ' (PRODUCTION)' : ''
    } - ${when}`;
    summary.className = r.status === 'passed' ? 'ok' : 'err';
    const lines = document.createElement('div');
    lines.className = 'lines';
    for (const l of r.lines) write(lines, l.text, l.tone as Tone);
    item.append(summary, lines);
    box.append(item);
  }
}

button('history-download').addEventListener('click', () => void loadHistory().then(downloadHistory));
button('history-clear').addEventListener('click', () => void clearHistory().then(renderHistory));

// ---- Creating with AI ------------------------------------------------------------------------------

initCreate({
  connectOrg,
  scriptFiles: () => files,
  defaultFolder,
  anthropicKey: () => settings?.anthropicKey,
  async saveScript(path, text, replacing) {
    await writeScript(path, text, replacing);
    showList();
    $('log').replaceChildren();
    log(`Saved ${path} to ${settings?.repo ?? 'the repo'}.`, 'ok');
    await loadScripts(path);
  },
  async teamNotes() {
    if (!repo || !repoInfo) return undefined;
    return repo.readOptional(TEAM_NOTES, repoInfo.defaultBranch);
  },
  async addTeamNotes() {
    if (!repo || !repoInfo || !settings) throw new Error('No repo connected.');
    await repo.writeFile(
      TEAM_NOTES,
      TEAM_NOTES_TEMPLATE,
      `Add ${TEAM_NOTES} (ForceClaw Steps)`,
      repoInfo.defaultBranch
    );
    void chrome.tabs.create({
      url: `https://github.com/${settings.repo}/edit/${repoInfo.defaultBranch}/${TEAM_NOTES}`,
    });
  },
  existingPaths: () => files.map((f) => f.path),
  openEditor: (group, file, text) => openEditor(group, file, text),
  close: () => showList(),
  stepLine,
});

initRecord({
  connectOrg,
  scriptFiles: () => files,
  defaultFolder,
  async saveScript(path, text) {
    if (!repo || !repoInfo) throw new Error('No repo connected.');
    await repo.writeFile(path, text, `Add ${path} (ForceClaw Steps)`, repoInfo.defaultBranch);
    showList();
    $('log').replaceChildren();
    log(`Saved ${path} to ${settings?.repo ?? 'the repo'}.`, 'ok');
    await loadScripts(path);
  },
  existingPaths: () => files.map((f) => f.path),
  tidyWithAi: (group, request, shown) => {
    $('list-view').hidden = true;
    openCreateWith(group, request, shown);
  },
  close: () => showList(),
});

// ---- Start -----------------------------------------------------------------------------------------

void loadSettings().then((loaded) => {
  settings = loaded;
  if (settings) void showMain();
  else showSetup(false);
});
