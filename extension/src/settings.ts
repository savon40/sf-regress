/** Extension settings, kept in chrome.storage.local (this browser profile only, never synced). */

export type Settings = {
  /** "owner/name" of the scripts repo. */
  repo: string;
  /** Fine-grained GitHub token. Never logged or shown. */
  githubToken: string;
};

const KEY = 'settings';

export async function loadSettings(): Promise<Settings | undefined> {
  const stored = (await chrome.storage.local.get(KEY))[KEY] as Partial<Settings> | undefined;
  return stored?.repo && stored.githubToken ? { repo: stored.repo, githubToken: stored.githubToken } : undefined;
}

export async function saveSettings(settings: Settings): Promise<void> {
  await chrome.storage.local.set({ [KEY]: settings });
}

export async function clearSettings(): Promise<void> {
  await chrome.storage.local.remove(KEY);
}
