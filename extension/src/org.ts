/**
 * Finds the API session for the org open in a tab and makes REST calls with it.
 *
 * Lightning pages live on *.lightning.force.com, but the session that the REST API accepts is the
 * `sid` cookie on the org's My Domain (*.my.salesforce.com). This is the approach Salesforce
 * Inspector uses. The session id is never logged or shown.
 */

const API_VERSION = 'v62.0';

export type OrgSession = {
  /** Origin of the tab's Lightning UI, e.g. https://acme--qa.sandbox.lightning.force.com */
  uiOrigin: string;
  /** Origin the REST API is called on, e.g. https://acme--qa.sandbox.my.salesforce.com */
  apiOrigin: string;
  sessionId: string;
};

export type QueryResult<T> = { totalSize: number; done: boolean; records: T[] };

const SALESFORCE_HOST = /\.(force\.com|salesforce\.com|salesforce-setup\.com)$/;

export async function findSession(tabUrl: string | undefined): Promise<OrgSession> {
  if (!tabUrl) throw new Error('The active tab has no URL. Open a Salesforce page first.');
  const url = new URL(tabUrl);
  if (url.protocol !== 'https:' || !SALESFORCE_HOST.test(url.hostname)) {
    throw new Error('The active tab is not a Salesforce page. Open your org, then try again.');
  }

  // 1. The usual case: swap the Lightning or Setup domain for the My Domain one.
  const myDomainHost = url.hostname
    .replace(/\.lightning\.force\.com$/, '.my.salesforce.com')
    .replace(/\.my\.salesforce-setup\.com$/, '.my.salesforce.com');
  const direct = await getSid(`https://${myDomainHost}`);
  if (direct && myDomainHost.endsWith('.my.salesforce.com')) {
    return { uiOrigin: url.origin, apiOrigin: `https://${myDomainHost}`, sessionId: direct };
  }

  // 2. Fallback: take the org id from the tab's own session and look for a My Domain session of the same org.
  const tabSid = await getSid(url.origin);
  const orgId = tabSid?.split('!')[0];
  if (orgId) {
    const cookies = await chrome.cookies.getAll({ name: 'sid', domain: 'salesforce.com', secure: true });
    const match = cookies.find((c) => c.value.startsWith(`${orgId}!`) && c.domain.endsWith('.my.salesforce.com'));
    if (match) {
      const host = match.domain.replace(/^\./, '');
      return { uiOrigin: url.origin, apiOrigin: `https://${host}`, sessionId: match.value };
    }
  }
  throw new Error('No Salesforce session found for this tab. Log in to the org in this browser, then try again.');
}

async function getSid(origin: string): Promise<string | undefined> {
  const cookie = await chrome.cookies.get({ url: origin, name: 'sid' });
  return cookie?.value;
}

export async function rest<T>(session: OrgSession, method: string, path: string, body?: unknown): Promise<T> {
  const response = await fetch(`${session.apiOrigin}/services/data/${API_VERSION}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${session.sessionId}`,
      Accept: 'application/json',
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (response.status === 204) return undefined as T;
  const text = await response.text();
  if (!response.ok) {
    let message = text;
    try {
      const errors = JSON.parse(text) as Array<{ errorCode?: string; message?: string }>;
      message = errors.map((e) => `${e.errorCode ?? 'ERROR'}: ${e.message ?? ''}`).join('; ');
    } catch {
      // not JSON - keep the raw text
    }
    throw new Error(`${method} ${path.split('?')[0]} failed (${response.status}): ${message}`);
  }
  return JSON.parse(text) as T;
}

export function query<T>(session: OrgSession, soql: string): Promise<QueryResult<T>> {
  return rest<QueryResult<T>>(session, 'GET', `/query?q=${encodeURIComponent(soql)}`);
}

export type OrgInfo = {
  id: string;
  name: string;
  isSandbox: boolean;
  organizationType: string;
  trialExpirationDate: string | null;
};

export async function orgInfo(session: OrgSession): Promise<OrgInfo> {
  const result = await query<{
    Id: string;
    Name: string;
    IsSandbox: boolean;
    OrganizationType: string;
    TrialExpirationDate: string | null;
  }>(session, 'SELECT Id, Name, IsSandbox, OrganizationType, TrialExpirationDate FROM Organization LIMIT 1');
  const org = result.records[0];
  return {
    id: org.Id,
    name: org.Name,
    isSandbox: org.IsSandbox,
    organizationType: org.OrganizationType,
    trialExpirationDate: org.TrialExpirationDate,
  };
}

/** Same rule as the CLI (src/engine/runner.ts): not a sandbox, Developer Edition or trial. */
export function isProduction(info: OrgInfo): boolean {
  return !info.isSandbox && info.organizationType !== 'Developer Edition' && !info.trialExpirationDate;
}
