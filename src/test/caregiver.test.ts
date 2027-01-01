import { describe, expect, it } from 'vitest';
import {
  buildFamilyCheckInMessage,
  dosesPerWeek,
  estimateDaysLeft,
  getLowStockMedicines,
  getMissedDoseAlert,
} from '../lib/caregiver';
import { AppDataStoreSchema, SCHEMA_VERSION, type Medicine, type ReminderEvent } from '../lib/schemas';

const nowIso = '2027-01-10T06:00:00.000Z';
const nowDate = new Date(nowIso);

function makeMed(overrides: Partial<Medicine> & Pick<Medicine, 'id' | 'genericName'>): Medicine {
  return {
    visitId: null,
    strength: '50 mg',
    releaseType: 'immediate',
    form: 'tablet',
    brand: null,
    company: 'Abbott',
    purpose: null,
    dose: '1 tablet',
    schedule: { times: ['08:00'], days: 'daily' },
    durationDays: 30,
    sideEffects: [],
    ingredients: [overrides.genericName],
    source: 'manual_entry',
    needsDoctorCheck: false,
    status: 'active',
    stockCount: null,
    createdAt: nowIso,
    updatedAt: nowIso,
    ...overrides,
  };
}

describe('Refill countdown math (daily + weekly)', () => {
  it('computes daily and weekly dosesPerWeek and estimateDaysLeft accurately', () => {
    const thyro = makeMed({
      id: 'm1',
      genericName: 'levothyroxine',
      brand: 'Thyronorm',
      stockCount: 3,
      schedule: { times: ['07:00'], days: 'daily' },
    });
    expect(dosesPerWeek(thyro)).toBe(7);
    expect(estimateDaysLeft(thyro)).toEqual({ dosesLeft: 3, daysLeft: 3, status: 'low' });

    const carb = makeMed({
      id: 'm2',
      genericName: 'carbamazepine',
      brand: 'Tegrital CR',
      stockCount: 4,
      schedule: { times: ['08:00', '20:00'], days: 'daily' },
    });
    expect(dosesPerWeek(carb)).toBe(14);
    expect(estimateDaysLeft(carb)).toEqual({ dosesLeft: 4, daysLeft: 2, status: 'critical' });

    const mtx = makeMed({
      id: 'm3',
      genericName: 'methotrexate',
      brand: 'Folitrax',
      stockCount: 2,
      schedule: { times: ['09:00'], days: ['sun'] },
    });
    expect(dosesPerWeek(mtx)).toBe(1);
    expect(estimateDaysLeft(mtx)).toEqual({ dosesLeft: 2, daysLeft: 14, status: 'ok' });

    const untracked = makeMed({ id: 'm4', genericName: 'paracetamol', stockCount: null });
    expect(estimateDaysLeft(untracked)).toEqual({ dosesLeft: null, daysLeft: null, status: 'untracked' });
  });

  it('sorts active low-stock medicines ascending by daysLeft and ignores stopped/untracked', () => {
    const meds = [
      makeMed({ id: 'a', genericName: 'levothyroxine', stockCount: 4 }), // 4d
      makeMed({ id: 'b', genericName: 'carbamazepine', stockCount: 4, schedule: { times: ['08:00', '20:00'], days: 'daily' } }), // 2d
      makeMed({ id: 'c', genericName: 'amlodipine', stockCount: 0 }), // 0d
      makeMed({ id: 'd', genericName: 'paracetamol', stockCount: 1, status: 'stopped' }),
      makeMed({ id: 'e', genericName: 'methotrexate', stockCount: 2, schedule: { times: ['09:00'], days: ['sun'] } }), // 14d
      makeMed({ id: 'f', genericName: 'cetirizine', stockCount: null }),
    ];
    const low = getLowStockMedicines(meds, 5);
    expect(low.map((x) => x.medicine.id)).toEqual(['c', 'b', 'a']);
    expect(low.map((x) => x.status)).toEqual(['critical', 'critical', 'low']);
  });
});

describe('48h missed-dose detection and family privacy guarantee', () => {
  const events: ReminderEvent[] = [
    {
      id: 'e1',
      medicineId: 'm1',
      slotKey: '2027-01-09|08:00',
      dueAt: '2027-01-09T02:15:00.000Z',
      status: 'skipped',
      respondedAt: '2027-01-09T03:00:00.000Z',
      idempotencyKey: 'k1',
    },
    {
      id: 'e2',
      medicineId: 'm2',
      slotKey: '2027-01-08|20:00',
      dueAt: '2027-01-08T14:15:00.000Z',
      status: 'skipped',
      respondedAt: '2027-01-08T15:00:00.000Z',
      idempotencyKey: 'k2',
    },
    {
      id: 'e3',
      medicineId: 'm1',
      slotKey: '2027-01-05|08:00',
      dueAt: '2027-01-05T02:15:00.000Z',
      status: 'skipped', // outside 48h window
      respondedAt: '2027-01-05T03:00:00.000Z',
      idempotencyKey: 'k3',
    },
    {
      id: 'e4',
      medicineId: 'm1',
      slotKey: '2027-01-09|20:00',
      dueAt: '2027-01-09T14:15:00.000Z',
      status: 'taken',
      respondedAt: '2027-01-09T14:20:00.000Z',
      idempotencyKey: 'k4',
    },
  ];

  it('flags needsCheckIn only when 2+ doses are skipped inside the last 48 hours', () => {
    expect(getMissedDoseAlert(events, nowDate)).toEqual({ count48h: 2, needsCheckIn: true });
    expect(getMissedDoseAlert(events.slice(0, 1), nowDate)).toEqual({ count48h: 1, needsCheckIn: false });
  });

  it('omits ALL medicine names by default (includeMedNames=false) in EN and NE', () => {
    const meds = [
      makeMed({ id: 'm1', genericName: 'levothyroxine', brand: 'Thyronorm', strength: '50 mcg', purpose: 'Thyroid', stockCount: 3 }),
      makeMed({ id: 'm2', genericName: 'carbamazepine', brand: 'Tegrital CR', strength: '200 mg', purpose: 'Seizure', stockCount: 4, schedule: { times: ['08:00', '20:00'], days: 'daily' } }),
    ];

    const enPrivate = buildFamilyCheckInMessage({
      patientName: 'Sita',
      caregiver: { name: 'Ramesh', relation: 'son' },
      medicines: meds,
      reminderEvents: events,
      lang: 'en',
      now: nowDate,
    });
    expect(enPrivate).toContain('1 of 4 doses');
    expect(enPrivate).toContain('2 medicine(s) running low');
    expect(enPrivate).toContain('2 doses skipped');
    for (const secret of ['levothyroxine', 'thyronorm', 'carbamazepine', 'tegrital', '50 mcg', '200 mg', 'thyroid', 'seizure']) {
      expect(enPrivate.toLowerCase()).not.toContain(secret);
    }

    const nePrivate = buildFamilyCheckInMessage({
      patientName: 'सीता',
      caregiver: { name: 'रमेश', relation: 'son' },
      medicines: meds,
      reminderEvents: events,
      lang: 'ne',
      now: nowDate,
    });
    for (const secret of ['levothyroxine', 'thyronorm', 'carbamazepine', 'tegrital', '50 mcg', '200 mg']) {
      expect(nePrivate.toLowerCase()).not.toContain(secret);
    }

    const enOptIn = buildFamilyCheckInMessage({
      patientName: 'Sita',
      caregiver: { name: 'Ramesh', relation: 'son' },
      medicines: meds,
      reminderEvents: events,
      lang: 'en',
      includeMedNames: true,
      now: nowDate,
    });
    expect(enOptIn).toContain('Tegrital CR');
    expect(enOptIn).toContain('Thyronorm');
    expect(enOptIn).toContain('~2 day(s) left');
  });
});

describe('Backward compatibility of AppDataStoreSchema', () => {
  it('parses legacy JSON backups lacking profile.caregiver and medicine.stockCount', () => {
    const legacy = {
      schemaVersion: SCHEMA_VERSION,
      mode: 'local',
      profile: {
        id: 'u1',
        fullName: 'Asha',
        email: 'asha@example.com',
        phone: '',
        birthYear: 1958,
        language: 'ne',
        onboardingCompleted: true,
        doctor: null,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      allergies: [],
      consents: [],
      medicines: [
        {
          id: 'm-legacy',
          visitId: null,
          genericName: 'paracetamol',
          strength: '500 mg',
          releaseType: 'immediate',
          form: 'tablet',
          brand: 'Cetamol',
          company: 'Nepal Pharma Lab',
          purpose: null,
          dose: '1 tablet',
          schedule: { times: ['08:00'], days: 'daily' },
          durationDays: 3,
          sideEffects: [],
          ingredients: ['paracetamol'],
          source: 'manual_entry',
          needsDoctorCheck: false,
          status: 'active',
          createdAt: nowIso,
          updatedAt: nowIso,
        },
      ],
      reminderEvents: [],
      packChecks: [],
      visits: [],
      prescriptionScans: [],
      whatsappAlerts: [],
      syncQueue: [],
      auditLogs: [],
      lastUpdatedAt: nowIso,
    };

    const parsed = AppDataStoreSchema.safeParse(legacy);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.profile.caregiver).toBeNull();
      expect(parsed.data.medicines[0]?.stockCount).toBeNull();
    }
  });
});
