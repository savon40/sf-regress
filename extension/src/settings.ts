/** Extension settings, kept in chrome.storage.local (this browser profile only, never synced). */

export type Settings = {
  /** "owner/name" of the scripts repo. */
  repo: string;
  /** Fine-grained GitHub token. Never logged or shown. */
  githubToken: string;
  /** The person's own Anthropic API key, for creating scripts with AI. Never logged or shown. */
  anthropicKey?: string;
};

const KEY = 'settings';

export async function loadSettings(): Promise<Settings | undefined> {
  const stored = (await chrome.storage.local.get(KEY))[KEY] as Partial<Settings> | undefined;
  if (!stored?.repo || !stored.githubToken) return undefined;
  return {
    repo: stored.repo,
    githubToken: stored.githubToken,
    ...(stored.anthropicKey ? { anthropicKey: stored.anthropicKey } : {}),
  };
}

export async function saveSettings(settings: Settings): Promise<void> {
  await chrome.storage.local.set({ [KEY]: settings });
}

export async function clearSettings(): Promise<void> {
  await chrome.storage.local.remove(KEY);
}
