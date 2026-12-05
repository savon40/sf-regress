/**
 * The org open in a tab: its API session, and an OrgClient (the engine's interface to Salesforce)
 * that calls the REST API with it.
 *
 * Lightning pages live on *.lightning.force.com, but the session the REST API accepts is the `sid`
 * cookie on the org's My Domain (*.my.salesforce.com) - the approach Salesforce Inspector uses.
 * The session id is never logged or shown.
 */
import type { GlobalObject, MetadataSource, RawDescribe, RawLayouts } from '../../src/engine/author/org-context.js';
import type { FieldInfo, OrgClient, OrgInfo, QueryResult, SfRecord } from '../../src/engine/types.js';

const API_VERSION = 'v62.0';

export type OrgSession = {
  /** Origin of the tab's Lightning UI, e.g. https://acme--qa.sandbox.lightning.force.com */
  uiOrigin: string;
  /** Origin the REST API is called on, e.g. https://acme--qa.sandbox.my.salesforce.com */
  apiOrigin: string;
  sessionId: string;
};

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
    return { uiOrigin: lightningOrigin(url), apiOrigin: `https://${myDomainHost}`, sessionId: direct };
  }

  // 2. Fallback: take the org id from the tab's own session and find a My Domain session of the same org.
  const tabSid = await getSid(url.origin);
  const orgId = tabSid?.split('!')[0];
  if (orgId) {
    const cookies = await chrome.cookies.getAll({ name: 'sid', domain: 'salesforce.com', secure: true });
    const match = cookies.find((c) => c.value.startsWith(`${orgId}!`) && c.domain.endsWith('.my.salesforce.com'));
    if (match) {
      const host = match.domain.replace(/^\./, '');
      return { uiOrigin: lightningOrigin(url), apiOrigin: `https://${host}`, sessionId: match.value };
    }
  }
  throw new Error('No Salesforce session found for this tab. Log in to the org in this browser, then try again.');
}

/** Relative paths in tests (/lightning/...) resolve against the Lightning domain, also when the tab is in Setup. */
function lightningOrigin(url: URL): string {
  return `https://${url.hostname.replace(/\.my\.salesforce-setup\.com$/, '.lightning.force.com')}`;
}

async function getSid(origin: string): Promise<string | undefined> {
  const cookie = await chrome.cookies.get({ url: origin, name: 'sid' });
  return cookie?.value;
}

type ApiError = { errorCode?: string; message?: string; fields?: string[] };

/** REST call. Errors read like the CLI's: "REQUIRED_FIELD_MISSING: Required fields are missing: [Name]". */
export async function rest<T>(session: OrgSession, method: string, path: string, body?: unknown): Promise<T> {
  const url = path.startsWith('/services/')
    ? `${session.apiOrigin}${path}`
    : `${session.apiOrigin}/services/data/${API_VERSION}${path}`;
  const response = await fetch(url, {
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
    let message = `HTTP ${response.status}: ${text.slice(0, 300)}`;
    try {
      const errors = JSON.parse(text) as ApiError[];
      message = errors
        .map(
          (e) => `${e.errorCode ?? 'ERROR'}: ${e.message ?? ''}${e.fields?.length ? ` [${e.fields.join(', ')}]` : ''}`
        )
        .join('; ');
    } catch {
      // not JSON - keep the raw text
    }
    if (response.status === 401) message = 'The Salesforce session has expired. Reload the org tab and try again.';
    throw new Error(message);
  }
  return JSON.parse(text) as T;
}

type RawQuery = { totalSize: number; done: boolean; records: SfRecord[]; nextRecordsUrl?: string };

const MAX_RECORDS = 10_000;

/** OrgClient for the engine, backed by the tab's session. */
export function orgClient(session: OrgSession): OrgClient {
  const fieldCache = new Map<string, Promise<FieldInfo[]>>();
  const client: OrgClient = {
    async create(sobject, fields): Promise<string> {
      const result = await rest<{ id: string }>(session, 'POST', `/sobjects/${encodeURIComponent(sobject)}`, fields);
      return result.id;
    },
    async update(sobject, id, fields): Promise<void> {
      await rest(session, 'PATCH', `/sobjects/${encodeURIComponent(sobject)}/${encodeURIComponent(id)}`, fields);
    },
    async delete(sobject, id): Promise<void> {
      await rest(session, 'DELETE', `/sobjects/${encodeURIComponent(sobject)}/${encodeURIComponent(id)}`);
    },
    async query(soql): Promise<QueryResult> {
      let page = await rest<RawQuery>(session, 'GET', `/query?q=${encodeURIComponent(soql)}`);
      const records = [...page.records];
      while (!page.done && page.nextRecordsUrl && records.length < MAX_RECORDS) {
        // eslint-disable-next-line no-await-in-loop
        page = await rest<RawQuery>(session, 'GET', page.nextRecordsUrl);
        records.push(...page.records);
      }
      return { totalSize: page.totalSize, done: page.done, records };
    },
    async getOrgInfo(): Promise<OrgInfo> {
      const result = await client.query(
        'SELECT Id, Name, OrganizationType, IsSandbox, TrialExpirationDate FROM Organization LIMIT 1'
      );
      const org = result.records[0] as {
        Id: string;
        Name: string;
        OrganizationType: string;
        IsSandbox: boolean;
        TrialExpirationDate: string | null;
      };
      // The running user (for $run.userId and cleaning up records created in the UI).
      const me =
        (await rest<{ id: string; username?: string }>(session, 'GET', '/chatter/users/me').catch(() => undefined)) ??
        (await rest<{ user_id: string; preferred_username?: string }>(session, 'GET', '/services/oauth2/userinfo')
          .then((u) => ({ id: u.user_id, username: u.preferred_username }))
          .catch(() => undefined));
      return {
        orgId: org.Id,
        name: org.Name,
        organizationType: org.OrganizationType,
        isSandbox: org.IsSandbox,
        trialExpirationDate: org.TrialExpirationDate,
        username: me?.username,
        userId: me?.id,
        instanceUrl: session.apiOrigin,
      };
    },
    async describeObjects(): Promise<Array<{ name: string; label: string }>> {
      const result = await rest<{ sobjects: Array<{ name: string; label: string }> }>(session, 'GET', '/sobjects');
      return result.sobjects.map((s) => ({ name: s.name, label: s.label }));
    },
    describeFields(sobject): Promise<FieldInfo[]> {
      const key = sobject.toLowerCase();
      let fields = fieldCache.get(key);
      if (!fields) {
        fields = rest<{ fields: FieldInfo[] }>(
          session,
          'GET',
          `/sobjects/${encodeURIComponent(sobject)}/describe`
        ).then((d) =>
          d.fields.map((f) => ({
            name: f.name,
            label: f.label,
            type: f.type,
            relationshipName: f.relationshipName ?? null,
          }))
        );
        fieldCache.set(key, fields);
        fields.catch(() => fieldCache.delete(key));
      }
      return fields;
    },
  };
  return client;
}

/** Org metadata for AI authoring (objects, fields, layouts), read with the tab's session. */
export function metadataSource(session: OrgSession, client: OrgClient): MetadataSource {
  const sobject = (name: string): string => `/sobjects/${encodeURIComponent(name)}`;
  return {
    describeGlobal: async () => (await rest<{ sobjects: GlobalObject[] }>(session, 'GET', '/sobjects')).sobjects,
    describeObject: (name) => rest<RawDescribe>(session, 'GET', `${sobject(name)}/describe`),
    describeLayouts: (name) => rest<RawLayouts>(session, 'GET', `${sobject(name)}/describe/layouts`),
    query: (soql) => client.query(soql),
  };
}
