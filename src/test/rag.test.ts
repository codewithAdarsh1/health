import { describe, expect, it } from 'vitest';
import healthKnowledgeJson from '../data/healthKnowledge.json';
import {
  getSuggestedRagQuestions,
  HEALTH_KNOWLEDGE_ARTICLES,
  retrieveRagContext,
} from '../lib/rag';
import type { Allergy, Medicine } from '../lib/schemas';

const now = '2027-01-01T00:00:00.000Z';

const sampleMeds: Medicine[] = [
  {
    id: 'm-carb',
    visitId: null,
    genericName: 'carbamazepine',
    strength: '200 mg',
    releaseType: 'sustained',
    form: 'tablet',
    brand: 'Tegrital CR',
    company: 'Novartis',
    purpose: 'Seizure control',
    dose: '1 tablet',
    schedule: { times: ['08:00', '20:00'], days: 'daily' },
    durationDays: 30,
    sideEffects: [],
    ingredients: ['carbamazepine'],
    source: 'visit_confirmed',
    needsDoctorCheck: false,
    status: 'active',
    createdAt: now,
    updatedAt: now,
  },
  {
    id: 'm-mtx',
    visitId: null,
    genericName: 'methotrexate',
    strength: '7.5 mg',
    releaseType: 'immediate',
    form: 'tablet',
    brand: 'Folitrax',
    company: 'Ipca',
    purpose: 'Joint care',
    dose: '1 tablet weekly',
    schedule: { times: ['09:00'], days: ['sun'] },
    durationDays: null,
    sideEffects: [],
    ingredients: ['methotrexate'],
    source: 'visit_confirmed',
    needsDoctorCheck: false,
    status: 'active',
    createdAt: now,
    updatedAt: now,
  },
];

const sampleAllergies: Allergy[] = [
  { id: 'a-pen', substance: 'Penicillin', note: 'Rash in 2024', createdAt: now },
];

describe('Bilingual health knowledge corpus', () => {
  it('contains 22 curated draft articles with unique IDs and NE/EN fields', () => {
    expect(healthKnowledgeJson.version).toBe('1.0-draft');
    expect(healthKnowledgeJson.disclaimer).toContain('not medical advice');
    expect(HEALTH_KNOWLEDGE_ARTICLES.length).toBe(22);

    const ids = new Set<string>();
    for (const a of HEALTH_KNOWLEDGE_ARTICLES) {
      expect(ids.has(a.id)).toBe(false);
      ids.add(a.id);
      expect(a.titleEn.trim().length).toBeGreaterThan(0);
      expect(a.titleNe.trim().length).toBeGreaterThan(0);
      expect(a.summaryEn.trim().length).toBeGreaterThan(0);
      expect(a.summaryNe.trim().length).toBeGreaterThan(0);
      expect(a.bulletsEn.length).toBeGreaterThanOrEqual(2);
      expect(a.bulletsNe.length).toBeGreaterThanOrEqual(2);
      expect(a.tags.length).toBeGreaterThanOrEqual(2);
      expect(a.sourceLabel.trim().length).toBeGreaterThan(0);
    }
  });
});

describe('Client-side BM25 RAG retriever', () => {
  it('prioritizes user personal medicine and allergy records', () => {
    const medRes = retrieveRagContext('What is my carbamazepine company and dose?', {
      medicines: sampleMeds,
      allergies: sampleAllergies,
      visits: [],
      packChecks: [],
      lang: 'en',
    });
    expect(medRes.confidence).not.toBe('none');
    expect(medRes.chunks[0]?.sourceType).toBe('my_record');
    expect(medRes.chunks[0]?.snippet.toLowerCase()).toContain('novartis');

    const allergyRes = retrieveRagContext('Do I have a penicillin allergy?', {
      medicines: sampleMeds,
      allergies: sampleAllergies,
      visits: [],
      packChecks: [],
      lang: 'en',
    });
    expect(allergyRes.chunks[0]?.sourceType).toBe('my_record');
    expect(allergyRes.chunks[0]?.title.toLowerCase()).toContain('penicillin');
  });

  it('retrieves Nepali Devanagari health guidance and Nepal catalog entries', () => {
    const guideRes = retrieveRagContext('मधुमेह र चिनी रोगको औषधि', {
      medicines: [],
      allergies: [],
      visits: [],
      packChecks: [],
      lang: 'ne',
    });
    expect(guideRes.confidence).not.toBe('none');
    expect(guideRes.chunks.some((c) => c.meta?.articleId === 'type2-diabetes')).toBe(true);

    const catRes = retrieveRagContext('What is Septran used for?', {
      medicines: [],
      allergies: [],
      visits: [],
      packChecks: [],
      lang: 'en',
    });
    expect(catRes.chunks.some((c) => c.sourceType === 'nepal_catalog' && c.title.toLowerCase().includes('cotrimoxazole'))).toBe(true);
  });

  it('abstains cleanly with confidence=none on off-topic and empty queries', () => {
    for (const q of ['', '   ', 'What is the weather in Pokhara tomorrow?', 'Write python code to sort a list', 'आजको फुटबल खेल कसले जित्यो?']) {
      const res = retrieveRagContext(q, {
        medicines: sampleMeds,
        allergies: sampleAllergies,
        visits: [],
        packChecks: [],
        lang: 'en',
      });
      expect(res.confidence).toBe('none');
      expect(res.chunks).toEqual([]);
      expect(res.retrievedFrom).toEqual([]);
    }
  });

  it('generates 4 concise personalized prompt chips in English and Nepali', () => {
    const enChips = getSuggestedRagQuestions(sampleMeds, sampleAllergies, 'en');
    const neChips = getSuggestedRagQuestions(sampleMeds, sampleAllergies, 'ne');
    expect(enChips).toHaveLength(4);
    expect(neChips).toHaveLength(4);
    expect(enChips.some((q) => q.toLowerCase().includes('methotrexate'))).toBe(true);
    expect(neChips.some((q) => q.includes('मेथोट्रेक्सेट'))).toBe(true);
    expect(enChips.some((q) => q.toLowerCase().includes('penicillin'))).toBe(true);
  });
});
