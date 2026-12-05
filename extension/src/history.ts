/**
 * Past runs, kept in this browser (chrome.storage.local) so there is a record of what each task
 * changed in which org. Newest first, capped. Downloadable as JSON.
 */

export type LogLine = { text: string; tone: string };

export type RunRecord = {
  at: string;
  script: string;
  path?: string;
  kind: 'test' | 'task';
  org: string;
  orgId: string;
  production: boolean;
  user?: string;
  status: 'passed' | 'failed';
  lines: LogLine[];
};

const KEY = 'runHistory';
const MAX_RUNS = 200;

export async function loadHistory(): Promise<RunRecord[]> {
  const stored = (await chrome.storage.local.get(KEY))[KEY];
  return Array.isArray(stored) ? (stored as RunRecord[]) : [];
}

export async function addRun(run: RunRecord): Promise<void> {
  const runs = await loadHistory();
  await chrome.storage.local.set({ [KEY]: [run, ...runs].slice(0, MAX_RUNS) });
}

export async function clearHistory(): Promise<void> {
  await chrome.storage.local.remove(KEY);
}

export function downloadHistory(runs: RunRecord[]): void {
  const blob = new Blob([JSON.stringify(runs, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `forceclaw-steps-runs-${new Date().toISOString().slice(0, 10)}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
