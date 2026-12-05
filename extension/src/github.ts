/**
 * The user's scripts repo on GitHub, through the REST API with a fine-grained personal access
 * token (Contents: read and write, on that one repo). The token is never logged or shown.
 */

export type RepoRef = { owner: string; name: string };

export type RepoInfo = RepoRef & { defaultBranch: string; private: boolean; canWrite: boolean; empty: boolean };

export type ScriptFile = { path: string; sha: string };

const API = 'https://api.github.com';

/** "owner/name", "https://github.com/owner/name(.git)" or "git@github.com:owner/name.git" -> RepoRef. */
export function parseRepo(text: string): RepoRef | undefined {
  const match = /^(?:https?:\/\/github\.com\/|git@github\.com:)?([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(text.trim());
  return match ? { owner: match[1], name: match[2] } : undefined;
}

export class GitHubError extends Error {
  public constructor(message: string, public readonly status: number) {
    super(message);
    this.name = 'GitHubError';
  }
}

export class GitHubRepo {
  public constructor(private readonly token: string, public readonly ref: RepoRef) {}

  private get base(): string {
    return `${API}/repos/${encodeURIComponent(this.ref.owner)}/${encodeURIComponent(this.ref.name)}`;
  }

  /** Checks the token can see the repo, and reads its default branch. */
  public async info(): Promise<RepoInfo> {
    const repo = await this.request<{
      default_branch: string;
      private: boolean;
      size: number;
      permissions?: { push?: boolean };
    }>('GET', this.base);
    const empty = await this.request('GET', `${this.base}/commits?per_page=1`).then(
      () => false,
      (error: unknown) => error instanceof GitHubError && error.status === 409 // "Git Repository is empty."
    );
    return {
      ...this.ref,
      defaultBranch: repo.default_branch,
      private: repo.private,
      canWrite: repo.permissions?.push ?? false,
      empty,
    };
  }

  /** Every YAML file in the repo (scripts), sorted by path. An empty repo has none. */
  public async listScripts(branch: string): Promise<ScriptFile[]> {
    let tree: { tree: Array<{ path: string; type: string; sha: string }>; truncated: boolean };
    try {
      tree = await this.request('GET', `${this.base}/git/trees/${encodeURIComponent(branch)}?recursive=1`);
    } catch (error) {
      if (error instanceof GitHubError && (error.status === 409 || error.status === 404)) return [];
      throw error;
    }
    return tree.tree
      .filter((t) => t.type === 'blob' && /\.ya?ml$/i.test(t.path) && !t.path.startsWith('.'))
      .map((t) => ({ path: t.path, sha: t.sha }))
      .sort((a, b) => a.path.localeCompare(b.path));
  }

  public async readFile(path: string, branch: string): Promise<string> {
    const response = await fetch(`${this.base}/contents/${encodePath(path)}?ref=${encodeURIComponent(branch)}`, {
      headers: { ...this.headers(), Accept: 'application/vnd.github.raw+json' },
    });
    if (!response.ok) throw await toError(response, `read ${path}`);
    return response.text();
  }

  /** A file's text, or undefined if it doesn't exist. */
  public async readOptional(path: string, branch: string): Promise<string | undefined> {
    try {
      return await this.readFile(path, branch);
    } catch (error) {
      if (error instanceof GitHubError && error.status === 404) return undefined;
      throw error;
    }
  }

  /**
   * Creates or updates one file in one commit; returns the file's new sha. `sha` is the version
   * being replaced: GitHub refuses the write if the file changed since (someone else's edit).
   */
  public async writeFile(
    path: string,
    content: string,
    message: string,
    branch?: string,
    sha?: string
  ): Promise<string> {
    const result = await this.request<{ content: { sha: string } }>(
      'PUT',
      `${this.base}/contents/${encodePath(path)}`,
      {
        message,
        content: toBase64(content),
        ...(branch ? { branch } : {}),
        ...(sha ? { sha } : {}),
      }
    );
    return result.content.sha;
  }

  /** Deletes one file in one commit. `sha` is the version being deleted. */
  public async deleteFile(path: string, sha: string, message: string, branch: string): Promise<void> {
    await this.request('DELETE', `${this.base}/contents/${encodePath(path)}`, { message, sha, branch });
  }

  private headers(): Record<string, string> {
    return {
      Authorization: `Bearer ${this.token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    };
  }

  private async request<T>(method: string, url: string, body?: unknown): Promise<T> {
    const response = await fetch(url, {
      method,
      headers: { ...this.headers(), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!response.ok) throw await toError(response, `${method} ${url.replace(API, '')}`);
    return (response.status === 204 ? undefined : await response.json()) as T;
  }
}

async function toError(response: Response, what: string): Promise<GitHubError> {
  let detail = '';
  try {
    detail = ((await response.json()) as { message?: string }).message ?? '';
  } catch {
    // no JSON body
  }
  const hints: Record<number, string> = {
    401: 'The GitHub token is invalid or has expired. Create a new one in Settings.',
    403: 'The GitHub token is not allowed to do this. It needs "Contents: Read and write" on this repo.',
    404: 'Repo not found - check the name, and that the token was given access to this repo.',
    409: 'This file changed on GitHub since you opened it. Click Refresh, then make your change again.',
  };
  return new GitHubError(
    hints[response.status] ?? `GitHub: ${what} failed (${response.status}) ${detail}`.trim(),
    response.status
  );
}

function encodePath(path: string): string {
  return path.split('/').map(encodeURIComponent).join('/');
}

function toBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** Pre-filled "new fine-grained token" page (the user still picks the repo). */
export function newTokenUrl(owner?: string): string {
  const params = new URLSearchParams({
    name: 'ForceClaw Steps',
    description: 'ForceClaw Steps Chrome extension: read and save scripts in my scripts repo.',
    expires_in: '90',
    contents: 'write',
    ...(owner ? { target_name: owner } : {}),
  });
  return `https://github.com/settings/personal-access-tokens/new?${params.toString()}`;
}

export const NEW_REPO_URL =
  'https://github.com/new?name=forceclaw-steps&visibility=private&description=Salesforce+tests+and+tasks+for+ForceClaw+Steps';
