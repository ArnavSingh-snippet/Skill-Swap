import { firebaseConfig } from '../config/env.ts';

const DOCS_ROOT = `projects/${firebaseConfig.projectId}/databases/${firebaseConfig.firestoreDatabaseId}/documents`;
const BASE_URL = `https://firestore.googleapis.com/v1/${DOCS_ROOT}`;

type FirestoreValue =
  | { stringValue: string }
  | { integerValue: string }
  | { doubleValue: number }
  | { booleanValue: boolean }
  | { nullValue: null }
  | { timestampValue: string }
  | { arrayValue: { values?: FirestoreValue[] } }
  | { mapValue: { fields?: Record<string, FirestoreValue> } };

export const SERVER_TIMESTAMP_SENTINEL = Symbol('SERVER_TIMESTAMP');

export function toFirestoreValue(val: unknown): FirestoreValue {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    if (Number.isInteger(val)) return { integerValue: String(val) };
    return { doubleValue: val };
  }
  if (typeof val === 'string') return { stringValue: val };
  if (val instanceof Date) return { timestampValue: val.toISOString() };
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map((item) => toFirestoreValue(item)) } };
  }
  if (typeof val === 'object') {
    const fields: Record<string, FirestoreValue> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v === SERVER_TIMESTAMP_SENTINEL || v === undefined) continue;
      fields[k] = toFirestoreValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

export function fromFirestoreValue(val: FirestoreValue | undefined): unknown {
  if (!val) return null;
  if ('nullValue' in val) return null;
  if ('booleanValue' in val) return val.booleanValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('stringValue' in val) return val.stringValue;
  if ('timestampValue' in val) return val.timestampValue;
  if ('arrayValue' in val) {
    return (val.arrayValue.values || []).map((v) => fromFirestoreValue(v));
  }
  if ('mapValue' in val) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val.mapValue.fields || {})) {
      out[k] = fromFirestoreValue(v);
    }
    return out;
  }
  return null;
}

export function decodeDocument<T = Record<string, unknown>>(doc: {
  name?: string;
  fields?: Record<string, FirestoreValue>;
}): (T & { id: string }) | null {
  if (!doc || !doc.name) return null;
  const parts = doc.name.split('/');
  const id = parts[parts.length - 1];
  const out: Record<string, unknown> = { id };
  for (const [k, v] of Object.entries(doc.fields || {})) {
    out[k] = fromFirestoreValue(v);
  }
  return out as T & { id: string };
}

function encodeFieldsAndTransforms(data: Record<string, unknown>, prefix = '') {
  const fields: Record<string, FirestoreValue> = {};
  const serverTimestampPaths: string[] = [];

  for (const [k, v] of Object.entries(data)) {
    const fieldPath = prefix ? `${prefix}.${k}` : k;
    if (v === SERVER_TIMESTAMP_SENTINEL) {
      serverTimestampPaths.push(fieldPath);
    } else if (v !== undefined) {
      fields[k] = toFirestoreValue(v);
    }
  }
  return { fields, serverTimestampPaths };
}

export async function getFirestoreDoc<T = Record<string, unknown>>(
  docPath: string,
  idToken: string
): Promise<(T & { id: string }) | null> {
  const res = await fetch(`${BASE_URL}/${docPath}`, {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (res.status === 404) return null;
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Firestore GET ${docPath} failed (${res.status}): ${text}`);
  }
  const json = await res.json();
  return decodeDocument<T>(json);
}

export interface QueryFilter {
  field: string;
  op: 'EQUAL' | 'NOT_EQUAL' | 'ARRAY_CONTAINS' | 'IN' | 'GREATER_THAN_OR_EQUAL' | 'LESS_THAN_OR_EQUAL';
  value: unknown;
}

export async function queryFirestore<T = Record<string, unknown>>(
  collectionId: string,
  idToken: string,
  options: {
    filters?: QueryFilter[];
    orderBy?: { field: string; direction?: 'ASCENDING' | 'DESCENDING' };
    limit?: number;
    parentPath?: string;
  } = {}
): Promise<Array<T & { id: string }>> {
  const structuredQuery: Record<string, unknown> = {
    from: [{ collectionId }],
    limit: options.limit ?? 50,
  };

  if (options.filters && options.filters.length > 0) {
    const fieldFilters = options.filters.map((f) => ({
      fieldFilter: {
        field: { fieldPath: f.field },
        op: f.op,
        value: toFirestoreValue(f.value),
      },
    }));
    structuredQuery.where =
      fieldFilters.length === 1
        ? fieldFilters[0]
        : { compositeFilter: { op: 'AND', filters: fieldFilters } };
  }

  if (options.orderBy) {
    structuredQuery.orderBy = [
      {
        field: { fieldPath: options.orderBy.field },
        direction: options.orderBy.direction || 'DESCENDING',
      },
    ];
  }

  const endpoint = options.parentPath
    ? `${BASE_URL}/${options.parentPath}:runQuery`
    : `${BASE_URL}:runQuery`;

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ structuredQuery }),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Firestore query ${collectionId} failed (${res.status}): ${text}`);
  }

  const rows = (await res.json()) as Array<{ document?: { name: string; fields?: Record<string, FirestoreValue> } }>;
  const results: Array<T & { id: string }> = [];
  for (const row of rows) {
    if (row.document) {
      const decoded = decodeDocument<T>(row.document);
      if (decoded) results.push(decoded);
    }
  }
  return results;
}

export async function createFirestoreDoc(
  docPath: string,
  data: Record<string, unknown>,
  idToken: string
): Promise<void> {
  const { fields, serverTimestampPaths } = encodeFieldsAndTransforms(data);
  const write: Record<string, unknown> = {
    update: {
      name: `${DOCS_ROOT}/${docPath}`,
      fields,
    },
    currentDocument: { exists: false },
  };
  if (serverTimestampPaths.length > 0) {
    write.updateTransforms = serverTimestampPaths.map((fieldPath) => ({
      fieldPath,
      setToServerValue: 'REQUEST_TIME',
    }));
  }

  const res = await fetch(`${BASE_URL}:commit`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ writes: [write] }),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Firestore CREATE ${docPath} failed (${res.status}): ${text}`);
  }
}

export async function updateFirestoreDoc(
  docPath: string,
  partialData: Record<string, unknown>,
  idToken: string
): Promise<void> {
  const { fields, serverTimestampPaths } = encodeFieldsAndTransforms(partialData);
  const updateMaskPaths = Object.keys(fields);

  const write: Record<string, unknown> = {
    update: {
      name: `${DOCS_ROOT}/${docPath}`,
      fields,
    },
    currentDocument: { exists: true },
  };
  if (updateMaskPaths.length > 0) {
    write.updateMask = { fieldPaths: updateMaskPaths };
  }

  if (serverTimestampPaths.length > 0) {
    write.updateTransforms = serverTimestampPaths.map((fieldPath) => ({
      fieldPath,
      setToServerValue: 'REQUEST_TIME',
    }));
  }

  const res = await fetch(`${BASE_URL}:commit`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ writes: [write] }),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Firestore UPDATE ${docPath} failed (${res.status}): ${text}`);
  }
}

export async function deleteFirestoreDoc(docPath: string, idToken: string): Promise<void> {
  const res = await fetch(`${BASE_URL}/${docPath}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (!res.ok && res.status !== 404) {
    const text = await res.text();
    throw new Error(`Firestore DELETE ${docPath} failed (${res.status}): ${text}`);
  }
}
