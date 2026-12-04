import type { Connection } from '@salesforce/core';
import type { FieldInfo, OrgClient, OrgInfo, QueryResult, SfRecord } from '../engine/types.js';
import type { GlobalObject, MetadataSource, RawDescribe, RawLayouts } from '../engine/author/org-context.js';

type SaveResult = {
  success: boolean;
  id?: string;
  errors?: Array<{ statusCode?: string; message?: string; fields?: string[] }>;
};
type SaveResultLike = SaveResult | SaveResult[];

/**
 * OrgClient backed by a @salesforce/core Connection (the same auth the sf CLI uses).
 * The engine's only link to jsforce; lives outside src/engine because @salesforce/core is Node-only.
 */
export function connectionClient(conn: Connection): OrgClient {
  // Describes don't change during a run; cache them so repeated asserts on an object cost one call.
  const fieldCache = new Map<string, Promise<FieldInfo[]>>();
  return {
    describeFields(sobject): Promise<FieldInfo[]> {
      const key = sobject.toLowerCase();
      let fields = fieldCache.get(key);
      if (!fields) {
        fields = call(async () => {
          const result = (await conn.describe(sobject)) as unknown as RawDescribe;
          return result.fields.map((f) => ({
            name: f.name,
            label: f.label,
            type: f.type,
            relationshipName: f.relationshipName ?? null,
          }));
        });
        fieldCache.set(key, fields);
        fields.catch(() => fieldCache.delete(key));
      }
      return fields;
    },
    async create(sobject, fields): Promise<string> {
      const result = await call(() => conn.sobject(sobject).create(fields) as Promise<SaveResultLike>);
      return checkSave(result, `create ${sobject}`);
    },
    async update(sobject, id, fields): Promise<void> {
      const result = await call(() => conn.sobject(sobject).update({ ...fields, Id: id }) as Promise<SaveResultLike>);
      checkSave(result, `update ${sobject} ${id}`);
    },
    async delete(sobject, id): Promise<void> {
      const result = await call(() => conn.sobject(sobject).destroy(id) as Promise<SaveResultLike>);
      checkSave(result, `delete ${sobject} ${id}`);
    },
    async query(soql): Promise<QueryResult> {
      const result = await call(async () => conn.query(soql, { autoFetch: true, maxFetch: 10_000 }));
      return {
        totalSize: result.totalSize,
        done: result.done,
        records: result.records as SfRecord[],
      } satisfies QueryResult;
    },
    async describeObjects(): Promise<Array<{ name: string; label: string }>> {
      const result = await call(() => conn.describeGlobal());
      return result.sobjects.map((s) => ({ name: s.name, label: s.label }));
    },
    async getOrgInfo(): Promise<OrgInfo> {
      const result = await conn.query<{
        Id: string;
        Name: string;
        OrganizationType: string;
        IsSandbox: boolean;
        TrialExpirationDate: string | null;
      }>('SELECT Id, Name, OrganizationType, IsSandbox, TrialExpirationDate FROM Organization LIMIT 1');
      const org = result.records[0];
      const username = conn.getUsername();
      let userId = conn.getAuthInfoFields().userId;
      if (!userId && username) {
        const user = await conn.query<{ Id: string }>(
          `SELECT Id FROM User WHERE Username = '${username.replace(/'/g, "\\'")}' LIMIT 1`
        );
        userId = user.records[0]?.Id;
      }
      return {
        orgId: org.Id,
        name: org.Name,
        organizationType: org.OrganizationType,
        isSandbox: org.IsSandbox,
        trialExpirationDate: org.TrialExpirationDate,
        username,
        userId,
        instanceUrl: conn.instanceUrl,
      };
    },
  };
}

/** MetadataSource backed by a Connection, for AI test authoring. Reads metadata only, never records. */
export function connectionMetadata(conn: Connection): MetadataSource {
  return {
    async describeGlobal(): Promise<GlobalObject[]> {
      const result = await call(() => conn.describeGlobal());
      return result.sobjects;
    },
    async describeObject(sobject): Promise<RawDescribe> {
      return call(async () => (await conn.describe(sobject)) as unknown as RawDescribe);
    },
    async describeLayouts(sobject): Promise<RawLayouts> {
      return call(() => conn.request<RawLayouts>(`/sobjects/${encodeURIComponent(sobject)}/describe/layouts`));
    },
    async query(soql): Promise<QueryResult> {
      return connectionClient(conn).query(soql);
    },
  };
}

/** Run a jsforce call and make its errors readable: "REQUIRED_FIELD_MISSING: Required fields are missing: [StageName]". */
async function call<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    const e = error as { errorCode?: string; name?: string; message?: string };
    const code = e.errorCode ?? (e.name && e.name !== 'Error' ? e.name : undefined);
    const text = e.message ?? String(error);
    throw new Error(code && !text.startsWith(code) ? `${code}: ${text}` : text, { cause: error });
  }
}

function checkSave(result: SaveResultLike, action: string): string {
  const save = Array.isArray(result) ? result[0] : result;
  if (!save?.success) {
    const errors = (save?.errors ?? [])
      .map(
        (e) => `${e.statusCode ?? 'ERROR'}: ${e.message ?? ''}${e.fields?.length ? ` [${e.fields.join(', ')}]` : ''}`
      )
      .join('; ');
    throw new Error(`Could not ${action}: ${errors || 'unknown error'}`);
  }
  return save.id as string;
}
