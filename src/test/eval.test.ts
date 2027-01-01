import { describe, expect, it } from 'vitest';
import nepalMedicinesJson from '../data/nepalMedicines.json';
import evalBenchmarkJson from '../data/evalBenchmark.json';
import { runFullEvaluation } from '../lib/evaluator';
import {
  getCatalogStats,
  getHighRiskEntry,
  lookupBrand,
  NEPAL_MEDICINE_CATALOG,
  normalizeText,
  searchNepalCatalog,
  STARTER_BRAND_MAP,
} from '../lib/safety';

describe('Nepal medicine catalog integrity (v2.0-draft)', () => {
  it('has version 2.0-draft, required disclaimer, and 60+ unique brand entries', () => {
    expect(nepalMedicinesJson.version).toBe('2.0-draft');
    expect(nepalMedicinesJson.disclaimer).toContain('Draft Nepal reference dataset');
    expect(NEPAL_MEDICINE_CATALOG.length).toBeGreaterThanOrEqual(60);

    const seenBrands = new Set<string>();
    for (const entry of NEPAL_MEDICINE_CATALOG) {
      const key = normalizeText(entry.brand);
      expect(seenBrands.has(key)).toBe(false);
      seenBrands.add(key);
      expect(entry.company.trim().length).toBeGreaterThan(0);
      expect(entry.genericName.trim().length).toBeGreaterThan(0);
      expect(entry.ingredients.length).toBeGreaterThan(0);
      expect(entry.strengths.length).toBeGreaterThan(0);
      expect(entry.releaseTypes.length).toBeGreaterThan(0);
      expect(entry.purposeEn.trim().length).toBeGreaterThan(0);
      expect(entry.purposeNe.trim().length).toBeGreaterThan(0);
    }
  });

  it('keeps high-risk and weekly-only flags strictly aligned with HIGH_RISK_MEDICINES', () => {
    for (const entry of NEPAL_MEDICINE_CATALOG) {
      const hr = getHighRiskEntry(entry.genericName);
      expect(entry.isHighRisk).toBe(hr !== null);
      expect(entry.weeklyOnlyWarning).toBe(Boolean(hr?.weeklyOnlyWarning));
    }
  });

  it('builds STARTER_BRAND_MAP and live stats from the catalog', () => {
    const stats = getCatalogStats();
    expect(stats.totalEntries).toBe(NEPAL_MEDICINE_CATALOG.length);
    expect(Object.keys(STARTER_BRAND_MAP).length).toBe(NEPAL_MEDICINE_CATALOG.length);
    expect(stats.uniqueCompanies).toBeGreaterThanOrEqual(12);
    expect(stats.uniqueGenerics).toBeGreaterThanOrEqual(35);
    expect(stats.highRiskEntries).toBeGreaterThanOrEqual(12);
    expect(stats.weeklyWarningEntries).toBeGreaterThanOrEqual(1);
    expect(lookupBrand('Cetamol 500 mg')?.genericName).toBe('paracetamol');
    expect(lookupBrand('Septran')?.ingredients).toContain('sulfamethoxazole');
    expect(lookupBrand('Tegrital CR')?.genericName).toBe('carbamazepine');
    expect(lookupBrand('UnknownBrandNotInCatalog')).toBeNull();
  });

  it('searches catalog accurately across brand, generic, company, and Nepali purpose', () => {
    expect(searchNepalCatalog('')).toEqual([]);
    expect(searchNepalCatalog('cetamol')[0]?.brand).toBe('Cetamol');
    expect(searchNepalCatalog('carbamazepine').length).toBeGreaterThanOrEqual(3);
    expect(searchNepalCatalog('Deurali-Janta').length).toBeGreaterThanOrEqual(2);
    expect(searchNepalCatalog('ज्वरो').length).toBeGreaterThanOrEqual(1);
    expect(searchNepalCatalog('sulfamethoxazole')[0]?.brand).toBe('Septran');
    expect(searchNepalCatalog('carbamazepine', 2)).toHaveLength(2);
  });
});

describe('Live deterministic evaluation benchmark', () => {
  it('contains 110+ labeled cases across all 7 suites meeting minimum coverage', () => {
    expect(evalBenchmarkJson.packChecks.length).toBeGreaterThanOrEqual(20);
    expect(evalBenchmarkJson.allergyChecks.length).toBeGreaterThanOrEqual(12);
    expect(evalBenchmarkJson.visitExtractions.length).toBeGreaterThanOrEqual(10);
    expect(evalBenchmarkJson.voiceCommands.length).toBeGreaterThanOrEqual(20);
    expect(evalBenchmarkJson.duplicateChecks.length).toBeGreaterThanOrEqual(8);
    expect(evalBenchmarkJson.ocrFuzzySafety.length).toBeGreaterThanOrEqual(10);
    expect(evalBenchmarkJson.ragRetrieval.length).toBeGreaterThanOrEqual(14);

    const total =
      evalBenchmarkJson.packChecks.length +
      evalBenchmarkJson.allergyChecks.length +
      evalBenchmarkJson.visitExtractions.length +
      evalBenchmarkJson.voiceCommands.length +
      evalBenchmarkJson.duplicateChecks.length +
      evalBenchmarkJson.ocrFuzzySafety.length +
      evalBenchmarkJson.ragRetrieval.length;
    expect(total).toBeGreaterThanOrEqual(110);
  });

  it('executes real production functions with zero critical misses and 100% pass rate', () => {
    const report = runFullEvaluation();
    expect(report.total).toBeGreaterThanOrEqual(110);
    expect(report.datasetCount).toBe(NEPAL_MEDICINE_CATALOG.length);
    expect(report.suiteResults).toHaveLength(7);
    expect(report.failures).toEqual([]);
    expect(report.criticalMisses).toBe(0);
    expect(report.passed).toBe(report.total);
    expect(report.accuracyPct).toBe(100);
    expect(report.durationMs).toBeGreaterThanOrEqual(0);
    expect(new Date(report.ranAt).toString()).not.toBe('Invalid Date');
  });
});
