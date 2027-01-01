import { describe, expect, it } from 'vitest';
import {
  detectDuplicateIngredients,
  evaluateAllergies,
  evaluatePackCheck,
  fuzzySuggestMedicines,
  getCatalogStats,
  getHighRiskEntry,
  hasWeeklySafeguardWarning,
  HIGH_RISK_MEDICINES,
  lookupBrand,
  NEPAL_MEDICINE_CATALOG,
  searchNepalCatalog,
  STARTER_BRAND_MAP,
} from '../lib/safety';
import type { Allergy, Medicine } from '../lib/schemas';

const baseMed: Medicine = {
  id: 'med-1',
  visitId: null,
  genericName: 'carbamazepine',
  strength: '200 mg',
  releaseType: 'sustained',
  form: 'tablet',
  brand: 'Tegrital CR',
  company: 'Novartis',
  purpose: null,
  dose: '1 tablet',
  schedule: { times: ['08:00', '20:00'], days: 'daily' },
  durationDays: 30,
  sideEffects: [],
  ingredients: ['carbamazepine'],
  source: 'visit_confirmed',
  needsDoctorCheck: false,
  status: 'active',
  createdAt: '2027-01-01T00:00:00.000Z',
  updatedAt: '2027-01-01T00:00:00.000Z',
};

describe('5-step pharmacy pack check (deterministic rules)', () => {
  it('returns match when generic, strength, releaseType, brand, and company all match', () => {
    const res = evaluatePackCheck(baseMed, {
      confirmed: true,
      readable: true,
      genericName: 'carbamazepine',
      strength: '200 mg',
      releaseType: 'sustained',
      form: 'tablet',
      brand: 'Tegrital CR',
      company: 'Novartis',
    });
    expect(res.result).toBe('match');
    expect(res.sameMedicineDifferentCompany).toBe(false);
    expect(res.isHighRisk).toBe(true);
  });

  it('returns check_company when same medicine comes from a DIFFERENT company', () => {
    const res = evaluatePackCheck(baseMed, {
      confirmed: true,
      readable: true,
      genericName: 'carbamazepine',
      strength: '200 mg',
      releaseType: 'sustained',
      form: 'tablet',
      brand: 'Tegrital CR',
      company: 'Other Pharma Ltd',
    });
    expect(res.result).toBe('check_company');
    expect(res.sameMedicineDifferentCompany).toBe(true);
  });

  it('flags check_company even for non-high-risk medicines (e.g. paracetamol)', () => {
    const para: Medicine = {
      ...baseMed,
      id: 'med-para',
      genericName: 'paracetamol',
      strength: '500 mg',
      releaseType: 'immediate',
      brand: 'Cetamol',
      company: 'Nepal Pharma Lab',
      ingredients: ['paracetamol'],
    };
    const res = evaluatePackCheck(para, {
      confirmed: true,
      readable: true,
      genericName: 'paracetamol',
      strength: '500 mg',
      releaseType: 'immediate',
      form: 'tablet',
      brand: 'Nico',
      company: 'Deurali-Janta',
    });
    expect(res.result).toBe('check_company');
    expect(res.sameMedicineDifferentCompany).toBe(true);
    expect(res.isHighRisk).toBe(false);
  });

  it('returns do_not_take on strength mismatch (400 mg vs 200 mg)', () => {
    const res = evaluatePackCheck(baseMed, {
      confirmed: true,
      readable: true,
      genericName: 'carbamazepine',
      strength: '400 mg',
      releaseType: 'sustained',
      form: 'tablet',
      brand: 'Tegrital CR',
      company: 'Novartis',
    });
    expect(res.result).toBe('do_not_take');
  });

  it('returns do_not_take on release type mismatch (immediate vs sustained)', () => {
    const res = evaluatePackCheck(baseMed, {
      confirmed: true,
      readable: true,
      genericName: 'carbamazepine',
      strength: '200 mg',
      releaseType: 'immediate',
      form: 'tablet',
      brand: 'Tegrital',
      company: 'Novartis',
    });
    expect(res.result).toBe('do_not_take');
  });

  it('returns different_medicine on different generic', () => {
    const res = evaluatePackCheck(baseMed, {
      confirmed: true,
      readable: true,
      genericName: 'phenytoin',
      strength: '200 mg',
      releaseType: 'sustained',
      form: 'tablet',
      brand: 'Eptoin',
      company: 'Abbott',
    });
    expect(res.result).toBe('different_medicine');
  });

  it('returns different_medicine if another active medicine shares generic with a different brand', () => {
    const secondBrand: Medicine = {
      ...baseMed,
      id: 'med-2',
      brand: 'Mazetol',
      company: 'Abbott',
    };
    const res = evaluatePackCheck(
      baseMed,
      {
        confirmed: true,
        readable: true,
        genericName: 'carbamazepine',
        strength: '200 mg',
        releaseType: 'sustained',
        form: 'tablet',
        brand: 'Tegrital CR',
        company: 'Novartis',
      },
      [],
      [baseMed, secondBrand],
    );
    expect(res.result).toBe('different_medicine');
    expect(res.reasons).toContain('duplicate_generic_different_brand');
  });

  it('returns not_checked when unconfirmed, unreadable, or strength missing', () => {
    expect(
      evaluatePackCheck(baseMed, {
        confirmed: false,
        readable: true,
        genericName: 'carbamazepine',
        strength: '200 mg',
        releaseType: 'sustained',
        form: 'tablet',
        brand: 'Tegrital CR',
        company: 'Novartis',
      }).result,
    ).toBe('not_checked');

    expect(
      evaluatePackCheck(baseMed, {
        confirmed: true,
        readable: false,
        genericName: 'carbamazepine',
        strength: '200 mg',
        releaseType: 'sustained',
        form: 'tablet',
        brand: 'Tegrital CR',
        company: 'Novartis',
      }).result,
    ).toBe('not_checked');

    expect(
      evaluatePackCheck(baseMed, {
        confirmed: true,
        readable: true,
        genericName: 'carbamazepine',
        strength: null,
        releaseType: 'sustained',
        form: 'tablet',
        brand: 'Tegrital CR',
        company: 'Novartis',
      }).result,
    ).toBe('not_checked');
  });

  it('maps unconfirmed release type on sustained-release medicine to not_checked (never silently matches)', () => {
    const res = evaluatePackCheck(baseMed, {
      confirmed: true,
      readable: true,
      genericName: 'carbamazepine',
      strength: '200 mg',
      releaseType: 'unknown',
      form: 'tablet',
      brand: 'Tegrital CR',
      company: 'Novartis',
    });
    expect(res.result).toBe('not_checked');
  });
});

describe('Allergy cross-check, high-risk list, and weekly safeguard', () => {
  const allergies: Allergy[] = [
    { id: 'a1', substance: 'Penicillin', note: null, createdAt: '2027-01-01T00:00:00.000Z' },
  ];

  it('flags penicillin class conflict for amoxicillin', () => {
    const res = evaluateAllergies('amoxicillin', ['amoxicillin'], allergies);
    expect(res.result).toBe('conflict');
    expect(res.matchedAllergies).toContain('Penicillin');
  });

  it('returns could_not_check for empty/unknown medicine (never safe)', () => {
    expect(evaluateAllergies('', [], allergies).result).toBe('could_not_check');
    expect(lookupBrand('UnknownMysteryBrandXYZ')).toBeNull();
  });

  it('returns no_match_found when no allergy conflicts exist', () => {
    expect(evaluateAllergies('paracetamol', ['paracetamol'], allergies).result).toBe('no_match_found');
  });

  it('contains all 18 draft high-risk medicines from migration 0001_init.sql', () => {
    expect(HIGH_RISK_MEDICINES.length).toBe(18);
    expect(getHighRiskEntry('methotrexate')?.weeklyOnlyWarning).toBe(true);
  });

  it('triggers weekly safeguard if methotrexate is configured daily', () => {
    expect(
      hasWeeklySafeguardWarning({
        genericName: 'methotrexate',
        schedule: { times: ['08:00'], days: 'daily' },
      }),
    ).toBe(true);
    expect(
      hasWeeklySafeguardWarning({
        genericName: 'methotrexate',
        schedule: { times: ['09:00'], days: ['sun'] },
      }),
    ).toBe(false);
  });

  it('detects sulfa and NSAID allergy classes and decimal strength mismatch', () => {
    const sulfaAllergies: Allergy[] = [
      { id: 'a2', substance: 'Sulfa', note: null, createdAt: '2027-01-01T00:00:00.000Z' },
      { id: 'a3', substance: 'NSAID', note: null, createdAt: '2027-01-01T00:00:00.000Z' },
    ];
    expect(evaluateAllergies(null, [], sulfaAllergies, 'Septran').result).toBe('conflict');
    expect(evaluateAllergies('diclofenac', ['diclofenac'], sulfaAllergies).result).toBe('conflict');

    const mtx: Medicine = {
      ...baseMed,
      id: 'med-mtx',
      genericName: 'methotrexate',
      strength: '5 mg',
      releaseType: 'immediate',
      brand: 'Folitrax',
      company: 'Ipca',
      ingredients: ['methotrexate'],
    };
    expect(
      evaluatePackCheck(mtx, {
        confirmed: true,
        readable: true,
        genericName: 'methotrexate',
        strength: '7.5 mg',
        releaseType: 'immediate',
        form: 'tablet',
        brand: 'Folitrax',
        company: 'Ipca',
      }).result,
    ).toBe('do_not_take');
  });

  it('loads versioned Nepal catalog into STARTER_BRAND_MAP with search and stats helpers', () => {
    const stats = getCatalogStats();
    expect(stats.totalEntries).toBe(NEPAL_MEDICINE_CATALOG.length);
    expect(stats.totalEntries).toBeGreaterThanOrEqual(60);
    expect(Object.keys(STARTER_BRAND_MAP).length).toBe(stats.totalEntries);
    expect(searchNepalCatalog('thyronorm')[0]?.genericName).toBe('levothyroxine');
    expect(searchNepalCatalog('unknown-medicine-xyz')).toEqual([]);
  });
});

describe('Duplicate active ingredients and fuzzy OCR suggestions', () => {
  it('flags shared paracetamol across Cetamol and Flexon without dose math', () => {
    const warnings = detectDuplicateIngredients([
      {
        id: 'm-cetamol',
        genericName: 'paracetamol',
        brand: 'Cetamol',
        ingredients: ['paracetamol'],
        status: 'active',
      },
      {
        id: 'm-flexon',
        genericName: 'ibuprofen + paracetamol',
        brand: 'Flexon',
        ingredients: ['ibuprofen', 'paracetamol'],
        status: 'active',
      },
    ]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toEqual({
      ingredient: 'paracetamol',
      medicineIds: ['m-cetamol', 'm-flexon'],
      medicineNames: ['Cetamol', 'Flexon'],
    });
    expect(Object.keys(warnings[0]!).sort()).toEqual(['ingredient', 'medicineIds', 'medicineNames']);
  });

  it('canonicalizes clavulanate alias, uses brand fallback, ignores stopped meds, and never self-flags', () => {
    const overlap = detectDuplicateIngredients([
      { id: 'm1', genericName: 'amoxicillin + clavulanate', brand: 'Augmentin', ingredients: [], status: 'active' },
      { id: 'm2', genericName: 'amoxicillin + clavulanate', brand: 'Clavam', ingredients: ['amoxicillin', 'clavulanic acid'], status: 'active' },
      { id: 'm3', genericName: 'paracetamol', brand: 'Cetamol', ingredients: [], status: 'stopped' },
      { id: 'm4', genericName: 'ibuprofen + paracetamol', brand: 'Flexon', ingredients: [], status: 'active' },
    ]);
    expect(overlap.map((w) => w.ingredient)).toEqual(['amoxicillin', 'clavulanic acid']);

    expect(
      detectDuplicateIngredients([
        { id: 'solo', genericName: 'ibuprofen + paracetamol', brand: 'Flexon', ingredients: ['ibuprofen', 'paracetamol'], status: 'active' },
      ]),
    ).toEqual([]);
  });

  it('returns ranked fuzzy suggestions >=65% and strictly rejects garbage/short tokens', () => {
    const cetamolHits = fuzzySuggestMedicines('Cetam0l');
    expect(cetamolHits.length).toBeGreaterThanOrEqual(1);
    expect(cetamolHits[0]?.entry.brand).toBe('Cetamol');
    expect(cetamolHits[0]?.matchedOn).toBe('brand');
    expect(cetamolHits[0]?.similarityPct).toBeGreaterThanOrEqual(80);

    const carbHits = fuzzySuggestMedicines('Carbamazepne', 2);
    expect(carbHits.length).toBeLessThanOrEqual(2);
    expect(carbHits[0]?.entry.genericName).toBe('carbamazepine');
    expect(carbHits[0]?.matchedOn).toBe('generic');

    const amoxHits = fuzzySuggestMedicines('Amoxcllin');
    expect(amoxHits[0]?.entry.genericName).toBe('amoxicillin');

    expect(fuzzySuggestMedicines('TotalGarbageXYZ')).toEqual([]);
    expect(fuzzySuggestMedicines('ab')).toEqual([]);
    expect(fuzzySuggestMedicines('')).toEqual([]);
    expect(fuzzySuggestMedicines('Cetam0l', 0)).toEqual([]);
  });
});
