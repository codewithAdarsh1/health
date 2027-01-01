import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type {
  Allergy,
  AppDataStore,
  ConsentType,
  DoctorLink,
  Language,
  Medicine,
  PackCheckRecord,
  PrescriptionScan,
  Profile,
  ReminderEvent,
  ReminderStatus,
  TabId,
  VisitRecord,
  WhatsAppAlert,
} from '../lib/schemas';
import {
  appendAuditLog,
  buildDemoMedicines,
  clearLocalStore,
  createEmptyStore,
  enqueueSync,
  exportStoreAsJson,
  loadLocalStore,
  makeId,
  parseImportedJson,
  saveLocalStore,
  syncQueueToSupabase,
} from '../lib/store';
import { buildTodaySlots, formatTimeDisplay, getNepalParts, nepalSlotToUtcIso } from '../lib/time';
import { PACK_RULE_VERSION } from '../lib/safety';
import { getSupabaseClient, isSupabaseConfigured } from '../lib/supabase';
import {
  routeVoiceCommand,
  speakText,
  stopSpeaking,
  type VoiceCommandMatch,
  type VoiceTrace,
} from '../lib/voice';
import { t, type TranslationKey } from '../lib/i18n';

export interface ToastMessage {
  id: string;
  text: string;
  tone: 'info' | 'success' | 'warning' | 'danger';
  actionLabel?: string;
  onAction?: () => void;
}

export interface WhatsAppPromptPayload {
  reason: WhatsAppAlert['reason'];
  shortSummary: string;
  referenceCode?: string;
  onSent?: (alert: WhatsAppAlert) => void;
}

export type { VoiceTrace } from '../lib/voice';

export interface LastVoiceCommand {
  transcript: string;
  match: VoiceCommandMatch;
  at: string;
}

interface AppContextValue {
  ready: boolean;
  authenticated: boolean;
  store: AppDataStore;
  lang: Language;
  online: boolean;
  syncing: boolean;
  supabaseReady: boolean;
  activeTab: TabId;
  scanSubTab: 'pack' | 'ocr';
  profileSubTab: 'settings' | 'data';
  packCheckMedicineId: string | null;
  highlightId: string | null;
  voiceOpen: boolean;
  aiModalOpen: boolean;
  liveVisitOpen: boolean;
  simpleMode: boolean;
  aiChatOpen: boolean;
  aiChatSeed: string;
  cameraAskOpen: boolean;
  familyModalOpen: boolean;
  speakingId: string | null;
  pendingVoiceAction: { transcript: string; match: VoiceCommandMatch } | null;
  voiceTrace: VoiceTrace | null;
  lastVoiceCommand: LastVoiceCommand | null;
  voiceMuted: boolean;
  waPrompt: WhatsAppPromptPayload | null;
  toasts: ToastMessage[];
  autoStartVisitToken: number;

  // Navigation
  setActiveTab: (tab: TabId) => void;
  setScanSubTab: (sub: 'pack' | 'ocr') => void;
  setProfileSubTab: (sub: 'settings' | 'data') => void;
  openPackCheckFor: (medicineId: string) => void;
  setVoiceOpen: (open: boolean) => void;
  setAiModalOpen: (open: boolean) => void;
  setLiveVisitOpen: (open: boolean) => void;
  setSimpleMode: (simple: boolean) => void;
  setAiChatOpen: (open: boolean) => void;
  openChatWithPrompt: (q?: string) => void;
  setCameraAskOpen: (open: boolean) => void;
  setFamilyModalOpen: (open: boolean) => void;
  tr: (key: TranslationKey) => string;
  toast: (
    text: string,
    tone?: ToastMessage['tone'],
    action?: { label: string; onAction: () => void; durationMs?: number },
  ) => void;
  triggerHighlight: (elementId: string) => void;

  // Auth & onboarding
  startLocalSession: () => void;
  signInWithSupabase: (email: string, password: string) => Promise<string | null>;
  signUpWithSupabase: (email: string, password: string) => Promise<string | null>;
  completeOnboarding: (updates: {
    language: Language;
    fullName: string;
    phone: string;
    birthYear: number | null;
    allergies: string[];
    doctor: DoctorLink | null;
    consents: Record<ConsentType, boolean>;
  }) => void;
  signOutAndWipe: () => Promise<void>;

  // Data mutations
  setLanguage: (language: Language) => void;
  updateProfile: (
    patch: Partial<Pick<Profile, 'fullName' | 'phone' | 'birthYear' | 'doctor' | 'caregiver'>>,
  ) => void;
  setConsent: (type: ConsentType, granted: boolean) => void;
  addAllergy: (substance: string, note?: string | null) => void;
  removeAllergy: (id: string) => void;
  upsertMedicine: (med: Medicine) => void;
  setMedicineStatus: (id: string, status: 'active' | 'stopped') => void;
  setMedicineStock: (id: string, count: number | null) => void;
  refillMedicine: (id: string, addCount: number) => void;
  deleteMedicine: (id: string) => void;
  loadDemoMedicines: () => void;
  loadFullDemoScenario: () => void;
  logDose: (medicineId: string, slotKey: string, dueAtUtc: string, status: ReminderStatus) => void;
  undoLastDose: () => boolean;
  recordPackCheck: (record: PackCheckRecord) => void;
  saveVisit: (visit: VisitRecord, confirmedMeds: Medicine[]) => void;
  savePrescriptionScan: (scan: PrescriptionScan, confirmedMeds?: Medicine[]) => void;
  recordWhatsAppAlert: (alert: WhatsAppAlert) => void;
  openWhatsAppPrompt: (payload: WhatsAppPromptPayload) => void;
  closeWhatsAppPrompt: () => void;
  triggerSync: () => Promise<void>;
  exportJson: () => void;
  importJson: (raw: string) => { ok: boolean; error?: string };

  // Voice & TTS
  handleVoiceTranscript: (transcript: string, options?: { fromMic?: boolean }) => void;
  confirmPendingVoiceAction: () => void;
  cancelPendingVoiceAction: () => void;
  clearVoiceTrace: () => void;
  setVoiceMuted: (muted: boolean) => void;
  readAloud: (id: string, text: string) => void;
  stopReadAloud: () => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);
  const [store, setStore] = useState<AppDataStore>(() => createEmptyStore());
  const [online, setOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true));
  const [syncing, setSyncing] = useState(false);
  const [activeTab, setActiveTab] = useState<TabId>('home');
  const [scanSubTab, setScanSubTab] = useState<'pack' | 'ocr'>('pack');
  const [profileSubTab, setProfileSubTab] = useState<'settings' | 'data'>('settings');
  const [packCheckMedicineId, setPackCheckMedicineId] = useState<string | null>(null);
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [aiModalOpen, setAiModalOpen] = useState(false);
  const [liveVisitOpen, setLiveVisitOpen] = useState(false);
  const [simpleMode, setSimpleModeState] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('swasthyasathi_simple_mode');
      return saved === null ? true : saved === '1';
    } catch {
      return true;
    }
  });
  const [aiChatOpen, setAiChatOpen] = useState(false);
  const [aiChatSeed, setAiChatSeed] = useState('');
  const [cameraAskOpen, setCameraAskOpen] = useState(false);
  const [familyModalOpen, setFamilyModalOpen] = useState(false);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [pendingVoiceAction, setPendingVoiceAction] = useState<{
    transcript: string;
    match: VoiceCommandMatch;
  } | null>(null);
  const [voiceTrace, setVoiceTrace] = useState<VoiceTrace | null>(null);
  const [lastVoiceCommand, setLastVoiceCommand] = useState<LastVoiceCommand | null>(null);
  const [voiceMuted, setVoiceMutedState] = useState<boolean>(() => {
    try {
      return localStorage.getItem('swasthyasathi_voice_muted') === '1';
    } catch {
      return false;
    }
  });
  const [waPrompt, setWaPrompt] = useState<WhatsAppPromptPayload | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [autoStartVisitToken, setAutoStartVisitToken] = useState(0);

  const highlightTimer = useRef<number | null>(null);
  const voiceTimersRef = useRef<number[]>([]);
  const lastDoseUndoRef = useRef<{
    medicineId: string;
    medicineName: string;
    slotKey: string;
    previousEvent: ReminderEvent | null;
    previousStockCount: number | null;
    eventId: string;
  } | null>(null);
  const storeRef = useRef(store);
  storeRef.current = store;

  const setSimpleMode = useCallback((simple: boolean) => {
    setSimpleModeState(simple);
    try {
      localStorage.setItem('swasthyasathi_simple_mode', simple ? '1' : '0');
    } catch {
      // ignore
    }
  }, []);

  const openChatWithPrompt = useCallback((q?: string) => {
    setAiChatSeed(q?.trim() ?? '');
    setVoiceOpen(false);
    setAiChatOpen(true);
  }, []);

  const setVoiceMuted = useCallback((muted: boolean) => {
    setVoiceMutedState(muted);
    if (muted) stopSpeaking();
    try {
      localStorage.setItem('swasthyasathi_voice_muted', muted ? '1' : '0');
    } catch {
      // ignore
    }
  }, []);

  const clearVoiceTimers = useCallback(() => {
    for (const id of voiceTimersRef.current) {
      window.clearTimeout(id);
    }
    voiceTimersRef.current = [];
  }, []);

  const scheduleVoiceTimer = useCallback((fn: () => void, ms: number) => {
    const id = window.setTimeout(fn, ms);
    voiceTimersRef.current.push(id);
  }, []);

  const clearVoiceTrace = useCallback(() => {
    clearVoiceTimers();
    setVoiceTrace(null);
  }, [clearVoiceTimers]);

  useEffect(() => {
    return () => {
      clearVoiceTimers();
      if (highlightTimer.current) window.clearTimeout(highlightTimer.current);
    };
  }, [clearVoiceTimers]);

  const lang = store.profile.language;
  const tr = useCallback((key: TranslationKey) => t(key, lang), [lang]);

  const toast = useCallback(
    (
      text: string,
      tone: ToastMessage['tone'] = 'info',
      action?: { label: string; onAction: () => void; durationMs?: number },
    ) => {
      const id = makeId();
      const wrappedAction = action
        ? () => {
            setToasts((prev) => prev.filter((item) => item.id !== id));
            action.onAction();
          }
        : undefined;
      setToasts((prev) => [
        ...prev.slice(-2),
        { id, text, tone, actionLabel: action?.label, onAction: wrappedAction },
      ]);
      const ms = action?.durationMs ?? (action ? 6000 : 3600);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((item) => item.id !== id));
      }, ms);
    },
    [],
  );

  const scrollToVisibleTarget = useCallback((elementId: string) => {
    if (typeof document === 'undefined') return;
    const candidates = [
      document.getElementById(elementId),
      document.getElementById(`${elementId}-desktop`),
    ];
    for (const el of candidates) {
      if (el && el.getClientRects().length > 0) {
        try {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        } catch {
          // ignore
        }
        break;
      }
    }
  }, []);

  const triggerHighlight = useCallback(
    (elementId: string) => {
      setHighlightId(elementId);
      scrollToVisibleTarget(elementId);
      // Retry scroll briefly in case a tab switch just mounted the target node
      window.setTimeout(() => scrollToVisibleTarget(elementId), 140);
      if (highlightTimer.current) window.clearTimeout(highlightTimer.current);
      highlightTimer.current = window.setTimeout(() => setHighlightId(null), 2200);
    },
    [scrollToVisibleTarget],
  );

  const mutateStore = useCallback((updater: (prev: AppDataStore) => AppDataStore) => {
    setStore((prev) => {
      const next: AppDataStore = {
        ...updater(prev),
        lastUpdatedAt: new Date().toISOString(),
      };
      void saveLocalStore(next);
      return next;
    });
  }, []);

  // Hydrate encrypted local store + optional Supabase auth session
  useEffect(() => {
    let active = true;
    async function init() {
      const local = await loadLocalStore();
      if (!active) return;

      const client = getSupabaseClient();
      if (client) {
        const { data } = await client.auth.getSession();
        if (data.session?.user) {
          const base = local ?? createEmptyStore(data.session.user.id, data.session.user.email ?? '');
          setStore({
            ...base,
            mode: 'supabase',
            profile: {
              ...base.profile,
              id: data.session.user.id,
              email: data.session.user.email ?? base.profile.email,
            },
          });
          setAuthenticated(true);
          setReady(true);
          return;
        }
      }

      if (local) {
        setStore(local);
        setAuthenticated(local.profile.onboardingCompleted || local.profile.fullName.length > 0 || local.mode === 'local');
      }
      setReady(true);
    }
    void init();
    return () => {
      active = false;
    };
  }, []);

  // Network online/offline listeners
  useEffect(() => {
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const triggerSync = useCallback(async () => {
    if (!isSupabaseConfigured || !online || syncing) return;
    setSyncing(true);
    try {
      const res = await syncQueueToSupabase(storeRef.current);
      mutateStore((prev) => ({ ...prev, syncQueue: res.remaining }));
      if (res.syncedCount > 0) {
        toast(
          lang === 'ne' ? `${res.syncedCount} डेटा Supabase मा सिङ्क भयो` : `Synced ${res.syncedCount} updates to Supabase`,
          'success',
        );
      } else if (res.error) {
        toast(res.error, 'warning');
      }
    } finally {
      setSyncing(false);
    }
  }, [lang, mutateStore, online, syncing, toast]);

  // Auto-sync queue when connection returns in Supabase mode
  useEffect(() => {
    if (online && authenticated && store.mode === 'supabase' && store.syncQueue.length > 0) {
      void triggerSync();
    }
  }, [online, authenticated, store.mode, store.syncQueue.length, triggerSync]);

  // Auth handlers
  const startLocalSession = useCallback(() => {
    const next = createEmptyStore();
    next.mode = 'local';
    next.profile.language = storeRef.current.profile.language;
    setStore(next);
    void saveLocalStore(next);
    setAuthenticated(true);
  }, []);

  const signInWithSupabase = useCallback(async (email: string, password: string): Promise<string | null> => {
    const client = getSupabaseClient();
    if (!client) return 'Supabase is not configured in .env';
    const { data, error } = await client.auth.signInWithPassword({ email, password });
    if (error || !data.user) return error?.message ?? 'Sign in failed';
    const next = createEmptyStore(data.user.id, data.user.email ?? email);
    next.mode = 'supabase';
    next.profile.language = storeRef.current.profile.language;
    setStore(next);
    void saveLocalStore(next);
    setAuthenticated(true);
    return null;
  }, []);

  const signUpWithSupabase = useCallback(async (email: string, password: string): Promise<string | null> => {
    const client = getSupabaseClient();
    if (!client) return 'Supabase is not configured in .env';
    const { data, error } = await client.auth.signUp({ email, password });
    if (error) return error.message;
    if (!data.user) return 'Check your email to confirm sign up';
    const next = createEmptyStore(data.user.id, data.user.email ?? email);
    next.mode = 'supabase';
    next.profile.language = storeRef.current.profile.language;
    setStore(next);
    void saveLocalStore(next);
    setAuthenticated(true);
    return null;
  }, []);

  const completeOnboarding = useCallback(
    (updates: {
      language: Language;
      fullName: string;
      phone: string;
      birthYear: number | null;
      allergies: string[];
      doctor: DoctorLink | null;
      consents: Record<ConsentType, boolean>;
    }) => {
      const now = new Date().toISOString();
      mutateStore((prev) => {
        const nextProfile: Profile = {
          ...prev.profile,
          language: updates.language,
          fullName: updates.fullName.trim(),
          phone: updates.phone.trim(),
          birthYear: updates.birthYear,
          doctor: updates.doctor,
          onboardingCompleted: true,
          updatedAt: now,
        };
        const nextAllergies: Allergy[] = updates.allergies
          .map((s) => s.trim())
          .filter(Boolean)
          .map((substance) => ({
            id: makeId(),
            substance,
            note: null,
            createdAt: now,
          }));
        const nextConsents = (['voice', 'recording', 'whatsapp', 'pharmacy_share'] as ConsentType[]).map(
          (type) => ({
            type,
            granted: updates.consents[type],
            version: '1.0',
            updatedAt: now,
          }),
        );
        let nextQueue = enqueueSync(prev.syncQueue, 'profiles', 'upsert', nextProfile.id, {
          fullName: nextProfile.fullName,
          email: nextProfile.email,
          phone: nextProfile.phone,
          birthYear: nextProfile.birthYear,
          language: nextProfile.language,
          onboardingCompleted: true,
          doctor: nextProfile.doctor,
          updatedAt: now,
        });
        for (const a of nextAllergies) {
          nextQueue = enqueueSync(nextQueue, 'allergies', 'upsert', a.id, a);
        }
        for (const c of nextConsents) {
          nextQueue = enqueueSync(nextQueue, 'consents', 'upsert', c.type, c);
        }
        return {
          ...prev,
          profile: nextProfile,
          allergies: nextAllergies,
          consents: nextConsents,
          syncQueue: nextQueue,
          auditLogs: appendAuditLog(prev.auditLogs, 'onboarding_completed', 'profile', nextProfile.id),
        };
      });
    },
    [mutateStore],
  );

  const signOutAndWipe = useCallback(async () => {
    stopSpeaking();
    const client = getSupabaseClient();
    if (client) {
      await client.auth.signOut().catch(() => {});
    }
    await clearLocalStore();
    setStore(createEmptyStore());
    setAuthenticated(false);
    setActiveTab('home');
    setVoiceOpen(false);
    setAiChatOpen(false);
    setAiChatSeed('');
    setCameraAskOpen(false);
    setFamilyModalOpen(false);
    setPendingVoiceAction(null);
    lastDoseUndoRef.current = null;
    clearVoiceTrace();
    setLastVoiceCommand(null);
    setWaPrompt(null);
  }, [clearVoiceTrace]);

  // Data mutations
  const setLanguage = useCallback(
    (language: Language) => {
      mutateStore((prev) => ({
        ...prev,
        profile: { ...prev.profile, language, updatedAt: new Date().toISOString() },
        syncQueue: enqueueSync(prev.syncQueue, 'profiles', 'upsert', prev.profile.id, {
          language,
          updatedAt: new Date().toISOString(),
        }),
      }));
    },
    [mutateStore],
  );

  const updateProfile = useCallback(
    (patch: Partial<Pick<Profile, 'fullName' | 'phone' | 'birthYear' | 'doctor' | 'caregiver'>>) => {
      const now = new Date().toISOString();
      mutateStore((prev) => {
        const nextProfile = { ...prev.profile, ...patch, updatedAt: now };
        return {
          ...prev,
          profile: nextProfile,
          syncQueue: enqueueSync(prev.syncQueue, 'profiles', 'upsert', nextProfile.id, {
            fullName: nextProfile.fullName,
            phone: nextProfile.phone,
            birthYear: nextProfile.birthYear,
            language: nextProfile.language,
            onboardingCompleted: nextProfile.onboardingCompleted,
            doctor: nextProfile.doctor,
            caregiver: nextProfile.caregiver ?? null,
            updatedAt: now,
          }),
          auditLogs: appendAuditLog(prev.auditLogs, 'profile_updated', 'profile', nextProfile.id),
        };
      });
    },
    [mutateStore],
  );

  const setConsent = useCallback(
    (type: ConsentType, granted: boolean) => {
      const now = new Date().toISOString();
      mutateStore((prev) => {
        const nextConsents = prev.consents.map((c) =>
          c.type === type ? { ...c, granted, updatedAt: now } : c,
        );
        const rec = nextConsents.find((c) => c.type === type);
        return {
          ...prev,
          consents: nextConsents,
          syncQueue: rec
            ? enqueueSync(prev.syncQueue, 'consents', 'upsert', type, rec)
            : prev.syncQueue,
          auditLogs: appendAuditLog(
            prev.auditLogs,
            granted ? `consent_granted_${type}` : `consent_revoked_${type}`,
            'consent',
            null,
          ),
        };
      });
    },
    [mutateStore],
  );

  const addAllergy = useCallback(
    (substance: string, note: string | null = null) => {
      const clean = substance.trim();
      if (!clean) return;
      const item: Allergy = { id: makeId(), substance: clean, note, createdAt: new Date().toISOString() };
      mutateStore((prev) => {
        if (prev.allergies.some((a) => a.substance.toLowerCase() === clean.toLowerCase())) return prev;
        return {
          ...prev,
          allergies: [...prev.allergies, item],
          syncQueue: enqueueSync(prev.syncQueue, 'allergies', 'upsert', item.id, item),
          auditLogs: appendAuditLog(prev.auditLogs, 'allergy_added', 'allergy', item.id),
        };
      });
    },
    [mutateStore],
  );

  const removeAllergy = useCallback(
    (id: string) => {
      mutateStore((prev) => ({
        ...prev,
        allergies: prev.allergies.filter((a) => a.id !== id),
        syncQueue: enqueueSync(prev.syncQueue, 'allergies', 'delete', id, {}),
        auditLogs: appendAuditLog(prev.auditLogs, 'allergy_removed', 'allergy', id),
      }));
    },
    [mutateStore],
  );

  const upsertMedicine = useCallback(
    (med: Medicine) => {
      mutateStore((prev) => {
        const exists = prev.medicines.some((m) => m.id === med.id);
        const medicines = exists
          ? prev.medicines.map((m) => (m.id === med.id ? med : m))
          : [med, ...prev.medicines];
        return {
          ...prev,
          medicines,
          syncQueue: enqueueSync(prev.syncQueue, 'medicines', 'upsert', med.id, med),
          auditLogs: appendAuditLog(prev.auditLogs, exists ? 'medicine_updated' : 'medicine_added', 'medicine', med.id),
        };
      });
    },
    [mutateStore],
  );

  const setMedicineStatus = useCallback(
    (id: string, status: 'active' | 'stopped') => {
      mutateStore((prev) => {
        const med = prev.medicines.find((m) => m.id === id);
        if (!med) return prev;
        const updated = { ...med, status, updatedAt: new Date().toISOString() };
        return {
          ...prev,
          medicines: prev.medicines.map((m) => (m.id === id ? updated : m)),
          syncQueue: enqueueSync(prev.syncQueue, 'medicines', 'upsert', id, updated),
          auditLogs: appendAuditLog(prev.auditLogs, `medicine_${status}`, 'medicine', id),
        };
      });
    },
    [mutateStore],
  );

  const setMedicineStock = useCallback(
    (id: string, count: number | null) => {
      const nextCount =
        count === null || !Number.isFinite(count)
          ? null
          : Math.max(0, Math.min(1000, Math.round(count)));
      mutateStore((prev) => {
        const med = prev.medicines.find((m) => m.id === id);
        if (!med) return prev;
        const updated: Medicine = {
          ...med,
          stockCount: nextCount,
          updatedAt: new Date().toISOString(),
        };
        return {
          ...prev,
          medicines: prev.medicines.map((m) => (m.id === id ? updated : m)),
          syncQueue: enqueueSync(prev.syncQueue, 'medicines', 'upsert', id, updated),
          auditLogs: appendAuditLog(prev.auditLogs, 'medicine_stock_updated', 'medicine', id),
        };
      });
    },
    [mutateStore],
  );

  const refillMedicine = useCallback(
    (id: string, addCount: number) => {
      const delta = Math.round(addCount);
      if (!Number.isFinite(delta) || delta === 0) return;
      const target = storeRef.current.medicines.find((m) => m.id === id);
      if (!target) return;
      const base = typeof target.stockCount === 'number' ? target.stockCount : 0;
      const nextCount = Math.max(0, Math.min(1000, base + delta));
      const medLabel = target.brand || target.genericName;
      mutateStore((prev) => {
        const med = prev.medicines.find((m) => m.id === id);
        if (!med) return prev;
        const updated: Medicine = {
          ...med,
          stockCount: nextCount,
          updatedAt: new Date().toISOString(),
        };
        return {
          ...prev,
          medicines: prev.medicines.map((m) => (m.id === id ? updated : m)),
          syncQueue: enqueueSync(prev.syncQueue, 'medicines', 'upsert', id, updated),
          auditLogs: appendAuditLog(prev.auditLogs, 'medicine_refilled', 'medicine', id),
        };
      });
      toast(
        lang === 'ne'
          ? `${medLabel}: स्टक ${nextCount} चक्की पुग्यो`
          : `${medLabel} refilled · ${nextCount} left`,
        'success',
      );
    },
    [lang, mutateStore, toast],
  );

  const deleteMedicine = useCallback(
    (id: string) => {
      mutateStore((prev) => ({
        ...prev,
        medicines: prev.medicines.filter((m) => m.id !== id),
        syncQueue: enqueueSync(prev.syncQueue, 'medicines', 'delete', id, {}),
        auditLogs: appendAuditLog(prev.auditLogs, 'medicine_deleted', 'medicine', id),
      }));
    },
    [mutateStore],
  );

  const loadDemoMedicines = useCallback(() => {
    const demo = buildDemoMedicines();
    mutateStore((prev) => {
      const existingIds = new Set(prev.medicines.map((m) => m.id));
      const toAdd = demo.filter((d) => !existingIds.has(d.id));
      if (toAdd.length === 0) return prev;
      let nextQueue = prev.syncQueue;
      for (const m of toAdd) {
        nextQueue = enqueueSync(nextQueue, 'medicines', 'upsert', m.id, m);
      }
      return {
        ...prev,
        medicines: [...toAdd, ...prev.medicines],
        syncQueue: nextQueue,
        auditLogs: appendAuditLog(prev.auditLogs, 'demo_medicines_loaded', 'medicine', null),
      };
    });
    toast(lang === 'ne' ? '४ नमुना औषधि थपियो' : 'Added 4 sample medicines', 'success');
  }, [lang, mutateStore, toast]);

  const loadFullDemoScenario = useCallback(() => {
    const now = new Date();
    const nowIso = now.toISOString();
    const baseDemo = buildDemoMedicines();
    const extraDemoMeds: Medicine[] = [
      {
        id: 'demo-full-flexon',
        visitId: null,
        genericName: 'ibuprofen + paracetamol',
        strength: '400 mg + 325 mg',
        releaseType: 'immediate',
        form: 'tablet',
        brand: 'Flexon',
        company: 'Lomus',
        purpose: '[Demo] Pain / inflammation — shares paracetamol with Cetamol',
        dose: '1 tablet after meal',
        schedule: { times: ['19:00'], days: 'daily' },
        durationDays: 7,
        sideEffects: ['Stomach upset'],
        ingredients: ['ibuprofen', 'paracetamol'],
        source: 'manual_entry',
        needsDoctorCheck: false,
        status: 'active',
        stockCount: 4,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      {
        id: 'demo-full-amoxil',
        visitId: null,
        genericName: 'amoxicillin',
        strength: '500 mg',
        releaseType: 'immediate',
        form: 'capsule',
        brand: 'Amoxil',
        company: 'GSK',
        purpose: '[Demo] Sample antibiotic — tests Penicillin allergy check',
        dose: '1 capsule',
        schedule: { times: ['08:00', '20:00'], days: 'daily' },
        durationDays: 5,
        sideEffects: ['Nausea', 'Rash'],
        ingredients: ['amoxicillin'],
        source: 'visit_confirmed',
        needsDoctorCheck: false,
        status: 'active',
        stockCount: 5,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
    ];
    const allDemoMeds = [...baseDemo, ...extraDemoMeds];

    // Deterministic 14-day factual demo history (daysAgo 13..1; leaves today pending for live demo)
    const generatedLogs: ReminderEvent[] = [];
    for (let daysAgo = 13; daysAgo >= 1; daysAgo--) {
      const dateRef = new Date(now.getTime() - daysAgo * 86_400_000);
      const { dateKey, weekday } = getNepalParts(dateRef);

      for (const med of allDemoMeds) {
        if (med.id === 'demo-full-flexon' && daysAgo > 7) continue;
        if (med.id === 'demo-full-amoxil' && daysAgo > 4) continue;
        const dueOnDay = med.schedule.days === 'daily' || med.schedule.days.includes(weekday);
        if (!dueOnDay) continue;

        for (const hhmm of med.schedule.times) {
          const slotKey = `${dateKey}|${hhmm}`;
          const dueAt = nepalSlotToUtcIso(dateKey, hhmm);
          // Recent 5 days all taken (clean 5-day streak); realistic spread earlier
          let status: ReminderStatus = 'taken';
          if (daysAgo > 5) {
            if (med.id === 'demo-paracetamol-500' && (daysAgo === 7 || daysAgo === 11)) {
              status = 'skipped';
            } else if (med.id === 'demo-carb-200' && hhmm === '20:00' && daysAgo === 9) {
              status = 'missed';
            } else if (med.id === 'demo-carb-200' && hhmm === '20:00' && daysAgo === 12) {
              status = 'skipped';
            } else if (med.id === 'demo-levo-50' && daysAgo === 10) {
              status = 'skipped';
            }
          }
          const logId = `demo-log-${med.id}-${dateKey}-${hhmm.replace(':', '')}`;
          generatedLogs.push({
            id: logId,
            medicineId: med.id,
            slotKey,
            dueAt,
            status,
            respondedAt: new Date(new Date(dueAt).getTime() + 12 * 60_000).toISOString(),
            idempotencyKey: logId,
          });
        }
      }
    }

    const demoPackCheck: PackCheckRecord = {
      id: 'demo-pack-check-company-1',
      medicineId: 'demo-carb-200',
      medicineName: 'carbamazepine 200 mg',
      pack: {
        confirmed: true,
        readable: true,
        genericName: 'carbamazepine',
        strength: '200 mg',
        releaseType: 'sustained',
        form: 'tablet',
        brand: 'Carbazin CR',
        company: 'Deurali-Janta',
      },
      result: 'check_company',
      allergyCheck: 'no_match_found',
      matchedAllergies: [],
      sameMedicineDifferentCompany: true,
      isHighRisk: true,
      ruleVersion: PACK_RULE_VERSION,
      createdAt: nowIso,
      idempotencyKey: 'demo-pack-check-company-1',
    };

    mutateStore((prev) => {
      let nextQueue = prev.syncQueue;

      // 1. Add Penicillin allergy only if empty (idempotent & non-destructive)
      let nextAllergies = prev.allergies;
      if (prev.allergies.length === 0) {
        const demoAllergy: Allergy = {
          id: 'demo-allergy-penicillin',
          substance: 'Penicillin',
          note: 'Sample demo allergy — clear anytime',
          createdAt: nowIso,
        };
        nextAllergies = [demoAllergy];
        nextQueue = enqueueSync(nextQueue, 'allergies', 'upsert', demoAllergy.id, demoAllergy);
      }

      // 2. Add missing demo meds (idempotent by ID)
      const existingMedIds = new Set(prev.medicines.map((m) => m.id));
      const medsToAdd = allDemoMeds.filter((m) => !existingMedIds.has(m.id));
      for (const m of medsToAdd) {
        nextQueue = enqueueSync(nextQueue, 'medicines', 'upsert', m.id, m);
      }

      // 3. Add missing 14-day dose logs (idempotent by idempotencyKey + medId::slotKey)
      const existingEventIds = new Set(prev.reminderEvents.map((e) => e.idempotencyKey));
      const existingSlots = new Set(prev.reminderEvents.map((e) => `${e.medicineId}::${e.slotKey}`));
      const logsToAdd = generatedLogs.filter(
        (ev) => !existingEventIds.has(ev.idempotencyKey) && !existingSlots.has(`${ev.medicineId}::${ev.slotKey}`),
      );
      for (const ev of logsToAdd) {
        nextQueue = enqueueSync(nextQueue, 'reminder_events', 'upsert', ev.id, ev, ev.idempotencyKey);
      }

      // 4. Add 1 check_company pack check record (idempotent by idempotencyKey)
      const hasPackCheck = prev.packChecks.some((p) => p.idempotencyKey === demoPackCheck.idempotencyKey);
      const nextPackChecks = hasPackCheck ? prev.packChecks : [demoPackCheck, ...prev.packChecks].slice(0, 100);
      if (!hasPackCheck) {
        nextQueue = enqueueSync(
          nextQueue,
          'pack_checks',
          'upsert',
          demoPackCheck.id,
          demoPackCheck,
          demoPackCheck.idempotencyKey,
        );
      }

      if (
        nextAllergies === prev.allergies &&
        medsToAdd.length === 0 &&
        logsToAdd.length === 0 &&
        hasPackCheck
      ) {
        return prev;
      }

      return {
        ...prev,
        allergies: nextAllergies,
        medicines: medsToAdd.length > 0 ? [...medsToAdd, ...prev.medicines] : prev.medicines,
        reminderEvents:
          logsToAdd.length > 0 ? [...logsToAdd, ...prev.reminderEvents] : prev.reminderEvents,
        packChecks: nextPackChecks,
        syncQueue: nextQueue,
        auditLogs: appendAuditLog(prev.auditLogs, 'demo_full_scenario_loaded', 'store', 'demo-full'),
      };
    });

    toast(
      lang === 'ne'
        ? 'नमुना १४-दिनको डेमो डेटा लोड भयो — प्रोफाइलबाट हटाउन सकिन्छ'
        : 'Sample 14-day demo scenario loaded — clear anytime in Profile',
      'success',
    );
  }, [lang, mutateStore, toast]);

  const undoLastDose = useCallback((): boolean => {
    const snap = lastDoseUndoRef.current;
    if (!snap) {
      toast(
        lang === 'ne' ? 'फिर्ता गर्ने हालको खुराक छैन' : 'No recent dose log to undo',
        'info',
      );
      return false;
    }
    lastDoseUndoRef.current = null;
    mutateStore((prev) => {
      const nextEvents = snap.previousEvent
        ? prev.reminderEvents.some(
            (e) => e.medicineId === snap.medicineId && e.slotKey === snap.slotKey,
          )
          ? prev.reminderEvents.map((e) =>
              e.medicineId === snap.medicineId && e.slotKey === snap.slotKey
                ? snap.previousEvent!
                : e,
            )
          : [snap.previousEvent, ...prev.reminderEvents]
        : prev.reminderEvents.filter(
            (e) => !(e.medicineId === snap.medicineId && e.slotKey === snap.slotKey),
          );
      let nextQueue = snap.previousEvent
        ? enqueueSync(
            prev.syncQueue,
            'reminder_events',
            'upsert',
            snap.previousEvent.id,
            snap.previousEvent,
            snap.previousEvent.idempotencyKey,
          )
        : enqueueSync(prev.syncQueue, 'reminder_events', 'delete', snap.eventId, {});

      let nextMedicines = prev.medicines;
      const targetMed = prev.medicines.find((m) => m.id === snap.medicineId);
      if (targetMed && (targetMed.stockCount ?? null) !== snap.previousStockCount) {
        const restoredMed: Medicine = {
          ...targetMed,
          stockCount: snap.previousStockCount,
          updatedAt: new Date().toISOString(),
        };
        nextMedicines = prev.medicines.map((m) => (m.id === snap.medicineId ? restoredMed : m));
        nextQueue = enqueueSync(nextQueue, 'medicines', 'upsert', restoredMed.id, restoredMed);
      }

      return {
        ...prev,
        medicines: nextMedicines,
        reminderEvents: nextEvents,
        syncQueue: nextQueue,
        auditLogs: appendAuditLog(prev.auditLogs, 'dose_undone', 'reminder_event', snap.eventId),
      };
    });
    toast(
      lang === 'ne' ? `${snap.medicineName} लग फिर्ता गरियो` : `Undid ${snap.medicineName} log`,
      'info',
    );
    return true;
  }, [lang, mutateStore, toast]);

  const logDose = useCallback(
    (medicineId: string, slotKey: string, dueAtUtc: string, status: ReminderStatus) => {
      const prevExisting =
        storeRef.current.reminderEvents.find(
          (e) => e.medicineId === medicineId && e.slotKey === slotKey,
        ) ?? null;
      const med = storeRef.current.medicines.find((m) => m.id === medicineId);
      const medName = med?.brand || med?.genericName || 'Medicine';
      const prevStock = typeof med?.stockCount === 'number' ? med.stockCount : null;
      const eventId = prevExisting ? prevExisting.id : makeId();
      const idempotencyKey = prevExisting ? prevExisting.idempotencyKey : makeId();
      const now = new Date().toISOString();

      lastDoseUndoRef.current = {
        medicineId,
        medicineName: medName,
        slotKey,
        previousEvent: prevExisting,
        previousStockCount: prevStock,
        eventId,
      };

      const event: ReminderEvent = {
        id: eventId,
        medicineId,
        slotKey,
        dueAt: dueAtUtc,
        status,
        respondedAt: now,
        idempotencyKey,
      };

      mutateStore((prev) => {
        const existingIdx = prev.reminderEvents.findIndex(
          (e) => e.medicineId === medicineId && e.slotKey === slotKey,
        );
        const reminderEvents =
          existingIdx >= 0
            ? prev.reminderEvents.map((e, i) => (i === existingIdx ? event : e))
            : [event, ...prev.reminderEvents];
        let nextQueue = enqueueSync(
          prev.syncQueue,
          'reminder_events',
          'upsert',
          event.id,
          event,
          event.idempotencyKey,
        );
        let nextMedicines = prev.medicines;
        const targetMed = prev.medicines.find((m) => m.id === medicineId);
        if (targetMed && typeof targetMed.stockCount === 'number') {
          let nextStock = targetMed.stockCount;
          if (status === 'taken' && prevExisting?.status !== 'taken' && targetMed.stockCount > 0) {
            nextStock = targetMed.stockCount - 1;
          } else if (prevExisting?.status === 'taken' && status !== 'taken') {
            nextStock = Math.min(1000, targetMed.stockCount + 1);
          }
          if (nextStock !== targetMed.stockCount) {
            const updatedMed: Medicine = {
              ...targetMed,
              stockCount: nextStock,
              updatedAt: now,
            };
            nextMedicines = prev.medicines.map((m) => (m.id === medicineId ? updatedMed : m));
            nextQueue = enqueueSync(nextQueue, 'medicines', 'upsert', updatedMed.id, updatedMed);
          }
        }
        return {
          ...prev,
          medicines: nextMedicines,
          reminderEvents,
          syncQueue: nextQueue,
          auditLogs: appendAuditLog(prev.auditLogs, `dose_${status}`, 'reminder_event', event.id),
        };
      });

      const statusText =
        status === 'taken'
          ? lang === 'ne'
            ? 'खाएँ'
            : 'Taken'
          : status === 'skipped'
            ? lang === 'ne'
              ? 'छोडेँ'
              : 'Skipped'
            : lang === 'ne'
              ? 'छुट्यो'
              : 'Missed';
      toast(
        lang === 'ne' ? `${medName}: ${statusText}` : `Marked ${statusText} · ${medName}`,
        status === 'taken' ? 'success' : 'info',
        {
          label: lang === 'ne' ? 'फिर्ता' : 'Undo',
          onAction: () => {
            undoLastDose();
          },
          durationMs: 6000,
        },
      );
    },
    [lang, mutateStore, toast, undoLastDose],
  );

  const recordPackCheck = useCallback(
    (record: PackCheckRecord) => {
      mutateStore((prev) => {
        // Deduplicate by idempotencyKey
        if (prev.packChecks.some((p) => p.idempotencyKey === record.idempotencyKey)) return prev;
        return {
          ...prev,
          packChecks: [record, ...prev.packChecks].slice(0, 100),
          syncQueue: enqueueSync(prev.syncQueue, 'pack_checks', 'upsert', record.id, {
            id: record.id,
            medicineId: record.medicineId,
            medicineName: record.medicineName,
            pack: record.pack,
            result: record.result,
            allergyCheck: record.allergyCheck,
            matchedAllergies: record.matchedAllergies,
            sameMedicineDifferentCompany: record.sameMedicineDifferentCompany,
            isHighRisk: record.isHighRisk,
            ruleVersion: record.ruleVersion,
            idempotencyKey: record.idempotencyKey,
            createdAt: record.createdAt,
          }, record.idempotencyKey),
          auditLogs: appendAuditLog(prev.auditLogs, `pack_check_${record.result}`, 'pack_check', record.id),
        };
      });
    },
    [mutateStore],
  );

  const saveVisit = useCallback(
    (visit: VisitRecord, confirmedMeds: Medicine[]) => {
      mutateStore((prev) => {
        let nextQueue = enqueueSync(prev.syncQueue, 'visits', 'upsert', visit.id, visit);
        for (const m of confirmedMeds) {
          nextQueue = enqueueSync(nextQueue, 'medicines', 'upsert', m.id, m);
        }
        return {
          ...prev,
          visits: [visit, ...prev.visits.filter((v) => v.id !== visit.id)],
          medicines: [...confirmedMeds, ...prev.medicines],
          syncQueue: nextQueue,
          auditLogs: appendAuditLog(prev.auditLogs, 'visit_saved', 'visit', visit.id),
        };
      });
    },
    [mutateStore],
  );

  const savePrescriptionScan = useCallback(
    (scan: PrescriptionScan, confirmedMeds: Medicine[] = []) => {
      mutateStore((prev) => {
        let nextQueue = enqueueSync(prev.syncQueue, 'prescription_scans', 'upsert', scan.id, scan);
        for (const m of confirmedMeds) {
          nextQueue = enqueueSync(nextQueue, 'medicines', 'upsert', m.id, m);
        }
        return {
          ...prev,
          prescriptionScans: [scan, ...prev.prescriptionScans.filter((s) => s.id !== scan.id)],
          medicines: confirmedMeds.length > 0 ? [...confirmedMeds, ...prev.medicines] : prev.medicines,
          syncQueue: nextQueue,
          auditLogs: appendAuditLog(prev.auditLogs, 'prescription_scan_saved', 'prescription_scan', scan.id),
        };
      });
    },
    [mutateStore],
  );

  const recordWhatsAppAlert = useCallback(
    (alert: WhatsAppAlert) => {
      mutateStore((prev) => ({
        ...prev,
        whatsappAlerts: [alert, ...prev.whatsappAlerts].slice(0, 80),
        syncQueue: enqueueSync(prev.syncQueue, 'whatsapp_alerts', 'upsert', alert.id, alert),
        auditLogs: appendAuditLog(prev.auditLogs, `whatsapp_${alert.reason}`, 'whatsapp_alert', alert.id),
      }));
    },
    [mutateStore],
  );

  const openWhatsAppPrompt = useCallback((payload: WhatsAppPromptPayload) => {
    setWaPrompt(payload);
  }, []);

  const closeWhatsAppPrompt = useCallback(() => {
    setWaPrompt(null);
  }, []);

  const openPackCheckFor = useCallback((medicineId: string) => {
    setPackCheckMedicineId(medicineId);
    setScanSubTab('pack');
    setActiveTab('scan');
  }, []);

  // Read aloud helpers
  const stopReadAloud = useCallback(() => {
    stopSpeaking();
    setSpeakingId(null);
  }, []);

  const readAloud = useCallback(
    (id: string, text: string) => {
      if (speakingId === id) {
        stopReadAloud();
        return;
      }
      setSpeakingId(id);
      const started = speakText(text, lang, () => setSpeakingId(null));
      if (!started) {
        setSpeakingId(null);
        toast(lang === 'ne' ? 'यो ब्राउजरमा आवाज वाचन उपलब्ध छैन' : 'Speech output unavailable', 'warning');
      }
    },
    [lang, speakingId, stopReadAloud, toast],
  );

  // JSON Export & Import (declared before voice executor so export_json command invokes it directly)
  const exportJson = useCallback(() => {
    const json = exportStoreAsJson(storeRef.current);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `swasthyasathi-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    toast(lang === 'ne' ? 'JSON फाइल डाउनलोड भयो' : 'JSON backup downloaded', 'success');
  }, [lang, toast]);

  // Voice command execution
  const executeVoiceMatch = useCallback(
    (match: VoiceCommandMatch, options?: { fromMic?: boolean }) => {
      const a = match.action;
      const fromMic = Boolean(options?.fromMic);
      const label = lang === 'ne' ? match.labelNe : match.labelEn;

      const speakBriefFeedback = (text: string) => {
        if (fromMic && !voiceMuted) {
          speakText(text, lang);
        }
      };

      if (a.kind === 'navigate') {
        setActiveTab(a.tab);
        if (a.tab === 'scan' && a.subTab && (a.subTab === 'pack' || a.subTab === 'ocr')) {
          setScanSubTab(a.subTab);
        }
        if (a.tab === 'profile' && a.subTab && (a.subTab === 'data' || a.subTab === 'settings')) {
          setProfileSubTab(a.subTab);
        }
        setVoiceOpen(false);
        triggerHighlight(a.highlightId);
        toast(label, 'info');
        speakBriefFeedback(label);
      } else if (a.kind === 'live_ai') {
        setLiveVisitOpen(a.open);
        if (a.open) setVoiceOpen(false);
        triggerHighlight(a.highlightId);
        toast(label, 'info');
      } else if (a.kind === 'ai_card') {
        setAiModalOpen(a.open);
        if (a.open) setVoiceOpen(false);
        triggerHighlight(a.highlightId);
        toast(label, 'info');
      } else if (a.kind === 'ask_ai') {
        setAiChatOpen(true);
        setVoiceOpen(false);
        triggerHighlight(a.highlightId);
        toast(label, 'info');
      } else if (a.kind === 'camera_ask') {
        setCameraAskOpen(true);
        setVoiceOpen(false);
        triggerHighlight(a.highlightId);
        toast(label, 'info');
      } else if (a.kind === 'family_update') {
        setFamilyModalOpen(true);
        setVoiceOpen(false);
        triggerHighlight(a.highlightId);
        toast(label, 'info');
      } else if (a.kind === 'set_simple_mode') {
        setSimpleMode(a.simple);
        triggerHighlight(a.highlightId);
        toast(label, 'info');
      } else if (a.kind === 'switch_language') {
        setLanguage(a.language);
        triggerHighlight(a.highlightId);
        const switchedMsg = a.language === 'ne' ? 'भाषा नेपालीमा बदलियो' : 'Switched to English';
        toast(switchedMsg, 'info');
        if (fromMic && !voiceMuted) {
          speakText(switchedMsg, a.language);
        }
      } else if (a.kind === 'read_today') {
        const slots = buildTodaySlots(storeRef.current.medicines, storeRef.current.reminderEvents);
        setActiveTab('home');
        setVoiceOpen(false);
        triggerHighlight(a.highlightId);
        if (slots.length === 0) {
          readAloud('today-summary', t('noDosesToday', lang));
        } else {
          const line = slots
            .map(
              (s) =>
                `${s.medicine.genericName} ${s.medicine.strength}, ${s.medicine.dose} at ${formatTimeDisplay(s.timeHHMM, lang)}`,
            )
            .join('. ');
          readAloud('today-summary', line);
        }
      } else if (a.kind === 'log_next_dose') {
        const slots = buildTodaySlots(storeRef.current.medicines, storeRef.current.reminderEvents);
        const nextPending = slots.find((s) => !s.event);
        if (!nextPending) {
          const doneMsg = lang === 'ne' ? 'आजका सबै खुराक भइसकेका छन्' : 'No pending doses left today';
          toast(doneMsg, 'info');
          speakBriefFeedback(doneMsg);
          return;
        }
        logDose(nextPending.medicine.id, nextPending.slotKey, nextPending.dueAtUtc, a.status);
        setActiveTab('home');
        triggerHighlight(a.highlightId);
        const loggedMsg =
          lang === 'ne'
            ? `${nextPending.medicine.genericName}: ${a.status === 'taken' ? 'खाएँ' : 'छोडेँ'}`
            : `${nextPending.medicine.genericName} marked ${a.status}`;
        speakBriefFeedback(loggedMsg);
      } else if (a.kind === 'undo_dose') {
        const ok = undoLastDose();
        setActiveTab('home');
        setVoiceOpen(false);
        triggerHighlight(a.highlightId);
        if (ok) speakBriefFeedback(label);
      } else if (a.kind === 'load_full_demo') {
        loadFullDemoScenario();
        setActiveTab('profile');
        setProfileSubTab('data');
        setVoiceOpen(false);
        triggerHighlight('nav-profile');
        speakBriefFeedback(label);
      } else if (a.kind === 'load_demo_meds') {
        loadDemoMedicines();
        setActiveTab('meds');
        setVoiceOpen(false);
        triggerHighlight(a.highlightId);
        speakBriefFeedback(label);
      } else if (a.kind === 'add_allergy') {
        const alreadyExists = storeRef.current.allergies.some(
          (item) => item.substance.toLowerCase() === a.substance.toLowerCase(),
        );
        addAllergy(a.substance);
        setActiveTab('profile');
        setProfileSubTab('settings');
        setVoiceOpen(false);
        triggerHighlight(a.highlightId);
        const msg = alreadyExists
          ? lang === 'ne'
            ? `${a.substance} पहिले नै एलर्जी सूचीमा छ`
            : `${a.substance} is already in your allergies`
          : lang === 'ne'
            ? `एलर्जी थपियो: ${a.substance}`
            : `Added allergy: ${a.substance}`;
        toast(msg, alreadyExists ? 'info' : 'success');
        speakBriefFeedback(msg);
      } else if (a.kind === 'export_json') {
        setActiveTab('profile');
        setProfileSubTab('data');
        setVoiceOpen(false);
        triggerHighlight(a.highlightId);
        exportJson();
        speakBriefFeedback(label);
      } else if (a.kind === 'print_card') {
        setActiveTab('meds');
        setVoiceOpen(false);
        triggerHighlight(a.highlightId);
        toast(lang === 'ne' ? 'प्रिन्ट कार्ड खुल्दै...' : 'Opening printable medicine card...', 'info');
        window.setTimeout(() => {
          try {
            window.print();
          } catch {
            // ignore in headless/unsupported contexts
          }
        }, 380);
      } else if (a.kind === 'start_visit_recording') {
        setActiveTab('visit');
        setVoiceOpen(false);
        setAutoStartVisitToken((n) => n + 1);
        triggerHighlight(a.highlightId);
        toast(label, 'info');
      } else {
        toast(label, 'warning');
      }
    },
    [addAllergy, exportJson, lang, loadDemoMedicines, loadFullDemoScenario, logDose, readAloud, setLanguage, setSimpleMode, toast, triggerHighlight, undoLastDose, voiceMuted],
  );

  const pendingFromMicRef = useRef(false);

  const handleVoiceTranscript = useCallback(
    (transcript: string, options?: { fromMic?: boolean }) => {
      const cleaned = transcript.trim();
      if (!cleaned) return;

      clearVoiceTimers();
      const fromMic = Boolean(options?.fromMic);
      const id = makeId();
      const at = new Date().toISOString();
      const match = routeVoiceCommand(cleaned);
      const targetId = 'highlightId' in match.action ? match.action.highlightId : null;
      const matchedLabel = lang === 'ne' ? match.labelNe : match.labelEn;

      setLastVoiceCommand({ transcript: cleaned, match, at });

      // Step 1: Heard
      setVoiceTrace({
        id,
        transcript: cleaned,
        matchedLabel: '',
        step: 'heard',
        targetId: null,
        requiresConfirmation: match.requiresConfirmation,
        at,
      });

      // Step 2: Matching
      scheduleVoiceTimer(() => {
        setVoiceTrace({
          id,
          transcript: cleaned,
          matchedLabel,
          step: 'matching',
          targetId,
          requiresConfirmation: match.requiresConfirmation,
          at,
        });
      }, 150);

      if (match.action.kind === 'unknown') {
        scheduleVoiceTimer(() => {
          setVoiceTrace({
            id,
            transcript: cleaned,
            matchedLabel,
            step: 'unknown',
            targetId: null,
            requiresConfirmation: false,
            at,
          });
          toast(matchedLabel, 'warning');
        }, 320);
        scheduleVoiceTimer(() => {
          setVoiceTrace((curr) => (curr?.id === id ? null : curr));
        }, 4200);
        return;
      }

      if (match.requiresConfirmation) {
        pendingFromMicRef.current = fromMic;
        // Step 3: Highlight target
        scheduleVoiceTimer(() => {
          setVoiceTrace({
            id,
            transcript: cleaned,
            matchedLabel,
            step: 'highlight',
            targetId,
            requiresConfirmation: true,
            at,
          });
          if (targetId) triggerHighlight(targetId);
        }, 310);

        // Step 4: Hold for explicit Yes/No confirmation
        scheduleVoiceTimer(() => {
          setVoiceTrace({
            id,
            transcript: cleaned,
            matchedLabel,
            step: 'confirm',
            targetId,
            requiresConfirmation: true,
            at,
          });
          setPendingVoiceAction({ transcript: cleaned, match });
        }, 500);
        return;
      }

      // Safe non-mutating command: Highlight -> Execute -> Fade trace cleanly
      scheduleVoiceTimer(() => {
        setVoiceTrace({
          id,
          transcript: cleaned,
          matchedLabel,
          step: 'highlight',
          targetId,
          requiresConfirmation: false,
          at,
        });
        if (targetId) triggerHighlight(targetId);
      }, 310);

      scheduleVoiceTimer(() => {
        executeVoiceMatch(match, { fromMic });
        setVoiceTrace({
          id,
          transcript: cleaned,
          matchedLabel,
          step: 'executed',
          targetId,
          requiresConfirmation: false,
          at,
        });
      }, 540);

      scheduleVoiceTimer(() => {
        setVoiceTrace((curr) => (curr?.id === id ? null : curr));
      }, 4200);
    },
    [clearVoiceTimers, executeVoiceMatch, lang, scheduleVoiceTimer, toast, triggerHighlight],
  );

  const confirmPendingVoiceAction = useCallback(() => {
    if (!pendingVoiceAction) return;
    const { transcript, match } = pendingVoiceAction;
    const fromMic = pendingFromMicRef.current;
    const targetId = 'highlightId' in match.action ? match.action.highlightId : null;
    const matchedLabel = lang === 'ne' ? match.labelNe : match.labelEn;
    const id = makeId();

    clearVoiceTimers();
    setPendingVoiceAction(null);
    executeVoiceMatch(match, { fromMic });
    setVoiceTrace({
      id,
      transcript,
      matchedLabel,
      step: 'executed',
      targetId,
      requiresConfirmation: true,
      at: new Date().toISOString(),
    });
    scheduleVoiceTimer(() => {
      setVoiceTrace((curr) => (curr?.id === id ? null : curr));
    }, 4200);
  }, [clearVoiceTimers, executeVoiceMatch, lang, pendingVoiceAction, scheduleVoiceTimer]);

  const cancelPendingVoiceAction = useCallback(() => {
    clearVoiceTimers();
    setPendingVoiceAction(null);
    setVoiceTrace(null);
    toast(lang === 'ne' ? 'कार्य रद्द गरियो' : 'Voice action cancelled', 'info');
  }, [clearVoiceTimers, lang, toast]);

  const importJson = useCallback(
    (raw: string): { ok: boolean; error?: string } => {
      const res = parseImportedJson(raw);
      if (!res.ok) return { ok: false, error: res.error };
      mutateStore(() => ({
        ...res.data,
        mode: storeRef.current.mode,
        auditLogs: appendAuditLog(res.data.auditLogs, 'json_imported', 'store', null),
      }));
      toast(lang === 'ne' ? 'JSON डेटा सफलतापूर्वक आयात भयो' : 'JSON data imported', 'success');
      return { ok: true };
    },
    [lang, mutateStore, toast],
  );

  const value = useMemo<AppContextValue>(
    () => ({
      ready,
      authenticated,
      store,
      lang,
      online,
      syncing,
      supabaseReady: isSupabaseConfigured,
      activeTab,
      scanSubTab,
      profileSubTab,
      packCheckMedicineId,
      highlightId,
      voiceOpen,
      aiModalOpen,
      liveVisitOpen,
      simpleMode,
      aiChatOpen,
      aiChatSeed,
      cameraAskOpen,
      familyModalOpen,
      speakingId,
      pendingVoiceAction,
      voiceTrace,
      lastVoiceCommand,
      voiceMuted,
      waPrompt,
      toasts,
      autoStartVisitToken,
      setActiveTab,
      setScanSubTab,
      setProfileSubTab,
      openPackCheckFor,
      setVoiceOpen,
      setAiModalOpen,
      setLiveVisitOpen,
      setSimpleMode,
      setAiChatOpen,
      openChatWithPrompt,
      setCameraAskOpen,
      setFamilyModalOpen,
      tr,
      toast,
      triggerHighlight,
      startLocalSession,
      signInWithSupabase,
      signUpWithSupabase,
      completeOnboarding,
      signOutAndWipe,
      setLanguage,
      updateProfile,
      setConsent,
      addAllergy,
      removeAllergy,
      upsertMedicine,
      setMedicineStatus,
      setMedicineStock,
      refillMedicine,
      deleteMedicine,
      loadDemoMedicines,
      loadFullDemoScenario,
      logDose,
      undoLastDose,
      recordPackCheck,
      saveVisit,
      savePrescriptionScan,
      recordWhatsAppAlert,
      openWhatsAppPrompt,
      closeWhatsAppPrompt,
      triggerSync,
      exportJson,
      importJson,
      handleVoiceTranscript,
      confirmPendingVoiceAction,
      cancelPendingVoiceAction,
      clearVoiceTrace,
      setVoiceMuted,
      readAloud,
      stopReadAloud,
    }),
    [
      ready,
      authenticated,
      store,
      lang,
      online,
      syncing,
      activeTab,
      scanSubTab,
      profileSubTab,
      packCheckMedicineId,
      highlightId,
      voiceOpen,
      aiModalOpen,
      liveVisitOpen,
      simpleMode,
      aiChatOpen,
      aiChatSeed,
      cameraAskOpen,
      familyModalOpen,
      speakingId,
      pendingVoiceAction,
      voiceTrace,
      lastVoiceCommand,
      voiceMuted,
      waPrompt,
      toasts,
      autoStartVisitToken,
      openPackCheckFor,
      setSimpleMode,
      openChatWithPrompt,
      tr,
      toast,
      triggerHighlight,
      startLocalSession,
      signInWithSupabase,
      signUpWithSupabase,
      completeOnboarding,
      signOutAndWipe,
      setLanguage,
      updateProfile,
      setConsent,
      addAllergy,
      removeAllergy,
      upsertMedicine,
      setMedicineStatus,
      setMedicineStock,
      refillMedicine,
      deleteMedicine,
      loadDemoMedicines,
      loadFullDemoScenario,
      logDose,
      undoLastDose,
      recordPackCheck,
      saveVisit,
      savePrescriptionScan,
      recordWhatsAppAlert,
      openWhatsAppPrompt,
      closeWhatsAppPrompt,
      triggerSync,
      exportJson,
      importJson,
      handleVoiceTranscript,
      confirmPendingVoiceAction,
      cancelPendingVoiceAction,
      clearVoiceTrace,
      setVoiceMuted,
      readAloud,
      stopReadAloud,
    ],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
