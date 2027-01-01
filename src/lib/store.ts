import {
  AppDataStoreSchema,
  SCHEMA_VERSION,
  type AppDataStore,
  type AuditLog,
  type ConsentRecord,
  type ConsentType,
  type Medicine,
  type SyncQueueItem,
} from './schemas';
import { getSupabaseClient } from './supabase';

const DB_NAME = 'swasthyasathi-vault';
const DB_STORE = 'kv';
const STORE_KEY = 'encrypted-app-store-v1';
const CRYPTO_KEY_ID = 'device-aes-gcm-key-v1';
const FALLBACK_STORAGE_KEY = 'swasthyasathi-json-v1';

export function makeId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `id-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function defaultConsents(nowIso: string = new Date().toISOString()): ConsentRecord[] {
  const types: ConsentType[] = ['voice', 'recording', 'whatsapp', 'pharmacy_share'];
  return types.map((type) => ({
    type,
    granted: false,
    version: '1.0',
    updatedAt: nowIso,
  }));
}

export function createEmptyStore(userId?: string, email = ''): AppDataStore {
  const now = new Date().toISOString();
  return {
    schemaVersion: SCHEMA_VERSION,
    mode: 'local',
    profile: {
      id: userId ?? makeId(),
      fullName: '',
      email,
      phone: '',
      birthYear: null,
      language: 'ne',
      onboardingCompleted: false,
      doctor: null,
      createdAt: now,
      updatedAt: now,
    },
    allergies: [],
    consents: defaultConsents(now),
    medicines: [],
    reminderEvents: [],
    packChecks: [],
    visits: [],
    prescriptionScans: [],
    whatsappAlerts: [],
    syncQueue: [],
    auditLogs: [],
    lastUpdatedAt: now,
  };
}

/**
 * Sample realistic Nepal medicines (fake demo data only) so new users can immediately test:
 * - Today's dose timeline (Morning / Afternoon / Evening)
 * - High-risk medicine badge + company-change pack check (Carbamazepine / Levothyroxine)
 * - Weekly medicine safeguard (Methotrexate on Sundays only)
 * - Allergy cross-check (Amoxicillin vs Penicillin allergy)
 */
export function buildDemoMedicines(): Medicine[] {
  const now = new Date().toISOString();
  return [
    {
      id: 'demo-carb-200',
      visitId: null,
      genericName: 'carbamazepine',
      strength: '200 mg',
      releaseType: 'sustained',
      form: 'tablet',
      brand: 'Tegrital CR',
      company: 'Novartis',
      purpose: 'Sample: Nerve / seizure control',
      dose: '1 tablet',
      schedule: { times: ['08:00', '20:00'], days: 'daily' },
      durationDays: 30,
      sideEffects: ['Dizziness', 'Drowsiness'],
      ingredients: ['carbamazepine'],
      source: 'visit_confirmed',
      needsDoctorCheck: false,
      status: 'active',
      stockCount: 6,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'demo-levo-50',
      visitId: null,
      genericName: 'levothyroxine',
      strength: '50 mcg',
      releaseType: 'immediate',
      form: 'tablet',
      brand: 'Thyronorm',
      company: 'Abbott',
      purpose: 'Sample: Thyroid hormone',
      dose: '1 tablet before breakfast',
      schedule: { times: ['07:00'], days: 'daily' },
      durationDays: 90,
      sideEffects: ['Fast heartbeat', 'Restlessness'],
      ingredients: ['levothyroxine'],
      source: 'visit_confirmed',
      needsDoctorCheck: false,
      status: 'active',
      stockCount: 3,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'demo-paracetamol-500',
      visitId: null,
      genericName: 'paracetamol',
      strength: '500 mg',
      releaseType: 'immediate',
      form: 'tablet',
      brand: 'Cetamol',
      company: 'Nepal Pharma Lab',
      purpose: 'Sample: Fever / mild pain',
      dose: '1 tablet',
      schedule: { times: ['13:00'], days: 'daily' },
      durationDays: 5,
      sideEffects: ['Nausea (rare)'],
      ingredients: ['paracetamol'],
      source: 'manual_entry',
      needsDoctorCheck: false,
      status: 'active',
      stockCount: 12,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'demo-mtx-weekly',
      visitId: null,
      genericName: 'methotrexate',
      strength: '7.5 mg',
      releaseType: 'immediate',
      form: 'tablet',
      brand: 'Folitrax',
      company: 'Ipca',
      purpose: 'Sample: Weekly dose only (NOT daily)',
      dose: '1 tablet once a week',
      schedule: { times: ['09:00'], days: ['sun'] },
      durationDays: 28,
      sideEffects: ['Mouth sores', 'Fatigue'],
      ingredients: ['methotrexate'],
      source: 'visit_confirmed',
      needsDoctorCheck: false,
      status: 'active',
      stockCount: 2,
      createdAt: now,
      updatedAt: now,
    },
  ];
}

export function appendAuditLog(
  logs: readonly AuditLog[],
  action: string,
  targetType: string,
  targetId: string | null = null,
): AuditLog[] {
  const entry: AuditLog = {
    id: makeId(),
    action,
    targetType,
    targetId,
    createdAt: new Date().toISOString(),
  };
  return [entry, ...logs].slice(0, 120);
}

export function enqueueSync(
  queue: readonly SyncQueueItem[],
  table: SyncQueueItem['table'],
  operation: SyncQueueItem['operation'],
  recordId: string,
  payload: Record<string, unknown>,
  idempotencyKey = makeId(),
): SyncQueueItem[] {
  // Deduplicate pending upsert for the same table + recordId
  const filtered = queue.filter((q) => !(q.table === table && q.recordId === recordId));
  return [
    ...filtered,
    {
      id: makeId(),
      table,
      operation,
      recordId,
      payload,
      idempotencyKey,
      createdAt: new Date().toISOString(),
      attempts: 0,
    },
  ];
}

// --- IndexedDB + Web Crypto AES-GCM Vault ---

function openVaultDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(DB_STORE)) {
        db.createObjectStore(DB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbGet<T>(key: string): Promise<T | undefined> {
  const db = await openVaultDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE, 'readonly');
    const req = tx.objectStore(DB_STORE).get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error);
  });
}

async function idbPut(key: string, value: unknown): Promise<void> {
  const db = await openVaultDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE, 'readwrite');
    const req = tx.objectStore(DB_STORE).put(value, key);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

async function idbClear(): Promise<void> {
  const db = await openVaultDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE, 'readwrite');
    const req = tx.objectStore(DB_STORE).clear();
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

async function getOrCreateAesKey(): Promise<CryptoKey | null> {
  if (typeof crypto === 'undefined' || !crypto.subtle) return null;
  try {
    const existing = await idbGet<CryptoKey>(CRYPTO_KEY_ID);
    if (existing) return existing;
    const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
      'encrypt',
      'decrypt',
    ]);
    await idbPut(CRYPTO_KEY_ID, key);
    return key;
  } catch {
    return null;
  }
}

interface EncryptedEnvelope {
  encrypted: true;
  iv: number[];
  data: number[];
}

export async function saveLocalStore(store: AppDataStore): Promise<void> {
  const json = JSON.stringify(store);
  try {
    const key = await getOrCreateAesKey();
    if (key) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const encoded = new TextEncoder().encode(json);
      const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoded);
      const envelope: EncryptedEnvelope = {
        encrypted: true,
        iv: Array.from(iv),
        data: Array.from(new Uint8Array(cipher)),
      };
      await idbPut(STORE_KEY, envelope);
      return;
    }
    await idbPut(STORE_KEY, json);
  } catch {
    try {
      localStorage.setItem(FALLBACK_STORAGE_KEY, json);
    } catch {
      // Storage quota or private mode — state stays in memory
    }
  }
}

export async function loadLocalStore(): Promise<AppDataStore | null> {
  try {
    const raw = await idbGet<EncryptedEnvelope | string>(STORE_KEY);
    let json: string | null = null;

    if (typeof raw === 'string') {
      json = raw;
    } else if (raw && typeof raw === 'object' && raw.encrypted) {
      const key = await getOrCreateAesKey();
      if (!key) return null;
      const iv = new Uint8Array(raw.iv);
      const data = new Uint8Array(raw.data);
      const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, data);
      json = new TextDecoder().decode(plain);
    } else {
      json = localStorage.getItem(FALLBACK_STORAGE_KEY);
    }

    if (!json) return null;
    const parsed = JSON.parse(json) as unknown;
    const validated = AppDataStoreSchema.safeParse(parsed);
    return validated.success ? validated.data : null;
  } catch {
    return null;
  }
}

export async function clearLocalStore(): Promise<void> {
  try {
    await idbClear();
  } catch {
    // ignore
  }
  try {
    localStorage.removeItem(FALLBACK_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export function exportStoreAsJson(store: AppDataStore): string {
  // Never export raw sync credentials; keep clean portable JSON matching schemaVersion
  const clean: AppDataStore = {
    ...store,
    lastUpdatedAt: new Date().toISOString(),
  };
  return JSON.stringify(clean, null, 2);
}

export function parseImportedJson(rawJson: string): { ok: true; data: AppDataStore } | { ok: false; error: string } {
  try {
    const parsed = JSON.parse(rawJson) as unknown;
    const result = AppDataStoreSchema.safeParse(parsed);
    if (!result.success) {
      return { ok: false, error: result.error.issues[0]?.message ?? 'Invalid schema' };
    }
    return { ok: true, data: result.data };
  } catch {
    return { ok: false, error: 'Invalid JSON file' };
  }
}

function camelToSnakeKey(key: string): string {
  return key.replace(/[A-Z]/g, (m) => `_${m.toLowerCase()}`);
}

function mapObjectKeysToSnake(obj: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined) continue;
    out[camelToSnakeKey(k)] = v;
  }
  return out;
}

const ON_CONFLICT_MAP: Partial<Record<SyncQueueItem['table'], string>> = {
  consents: 'user_id,type',
  reminder_events: 'user_id,medicine_id,slot_key',
  pack_checks: 'user_id,idempotency_key',
};

/**
 * Flush queued mutations to Supabase tables when user is signed in & online.
 * Uses strict idempotent upserts keyed by user_id = auth.uid() (enforced by Postgres RLS).
 */
export async function syncQueueToSupabase(
  store: AppDataStore,
): Promise<{ syncedCount: number; remaining: SyncQueueItem[]; error: string | null }> {
  const client = getSupabaseClient();
  if (!client || store.syncQueue.length === 0) {
    return { syncedCount: 0, remaining: store.syncQueue, error: null };
  }

  const { data: sessionData } = await client.auth.getUser();
  const user = sessionData.user;
  if (!user) {
    return { syncedCount: 0, remaining: store.syncQueue, error: 'Not authenticated' };
  }

  let syncedCount = 0;
  const remaining: SyncQueueItem[] = [];
  let lastError: string | null = null;

  for (const item of store.syncQueue) {
    try {
      if (item.operation === 'delete') {
        const { error } = await client
          .from(item.table)
          .delete()
          .eq('id', item.recordId)
          .eq('user_id', user.id);
        if (error) throw error;
      } else {
        const snakePayload = mapObjectKeysToSnake(item.payload);
        // Strip local-only fields that do not exist as columns
        if (item.table === 'pack_checks') {
          if ('allergy' in snakePayload) delete snakePayload.allergy;
        }
        const row: Record<string, unknown> = {
          ...snakePayload,
          id: item.table === 'profiles' ? user.id : item.recordId,
        };
        if (item.table === 'profiles') {
          delete row.user_id;
        } else {
          row.user_id = user.id;
        }
        const onConflict = ON_CONFLICT_MAP[item.table];
        const { error } = await client
          .from(item.table)
          .upsert(row, onConflict ? { onConflict } : undefined);
        if (error) throw error;
      }
      syncedCount += 1;
    } catch (err) {
      lastError = err instanceof Error ? err.message : 'Sync failed';
      remaining.push({ ...item, attempts: item.attempts + 1 });
    }
  }

  return { syncedCount, remaining, error: lastError };
}
