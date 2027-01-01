import { describe, expect, it } from 'vitest';
import {
  AI_DISCLOSURE,
  answerRagChatQuery,
  generateHomeSmartSuggestions,
  generateLiveVisitSuggestions,
  runAiVisitAssistant,
  runGeminiVisionOcr,
} from '../lib/ai';
import { createEmptyStore, buildDemoMedicines } from '../lib/store';
import type { Allergy } from '../lib/schemas';

describe('Mandatory AI Integration (Approach A + B/C fallback)', () => {
  const allergies: Allergy[] = [
    { id: 'a1', substance: 'Penicillin', note: null, createdAt: '2027-01-01T00:00:00.000Z' },
  ];

  it('flags live allergy conflicts, high-risk brands, and weekly warnings during consultation', () => {
    const res = generateLiveVisitSuggestions(
      'Tab Amoxicillin 500 mg 1-0-1. Tab Carbamazepine 200 mg SR by Novartis. Tab Methotrexate 7.5 mg once a week Sunday.',
      allergies,
      'en',
    );
    expect(res.allergyAlerts.length).toBeGreaterThan(0);
    expect(res.highRiskHits).toContain('carbamazepine');
    expect(res.highRiskHits).toContain('methotrexate');
    expect(res.suggestions.some((s) => s.severity === 'danger')).toBe(true);
    expect(res.suggestions.some((s) => s.category === 'weekly_guard')).toBe(true);
    expect(res.detectedMeds.length).toBe(3);
  });

  it('returns starter non-diagnostic questions safely when transcript is empty', () => {
    const res = generateLiveVisitSuggestions('', allergies, 'en');
    expect(res.detectedMeds).toHaveLength(0);
    expect(res.allergyAlerts).toHaveLength(0);
    expect(res.suggestions.length).toBeGreaterThan(0);
    expect(res.suggestions.every((s) => s.severity === 'info')).toBe(true);
  });

  it('groups multiple unverified high-risk pack checks into one concise Home suggestion', () => {
    const store = createEmptyStore('u-1', 'demo@example.com');
    store.medicines = buildDemoMedicines();
    const tips = generateHomeSmartSuggestions({
      profile: store.profile,
      medicines: store.medicines,
      allergies: store.allergies,
      packChecks: store.packChecks,
      prescriptionScans: store.prescriptionScans,
      visits: store.visits,
      reminderEvents: store.reminderEvents,
    });
    const packCheckTips = tips.filter((t) => t.actionType === 'pack_check');
    expect(packCheckTips).toHaveLength(1);
    expect(packCheckTips[0]?.id).toBe('home-hr-group');
    expect(packCheckTips[0]?.titleEn).toContain('3 high-risk packs');
    expect(tips.some((t) => t.actionType === 'profile')).toBe(true);
  });

  it('shows single-medicine pack suggestion when only one high-risk med needs checking', () => {
    const store = createEmptyStore('u-1', 'demo@example.com');
    store.medicines = buildDemoMedicines().filter((m) => m.genericName === 'carbamazepine');
    const tips = generateHomeSmartSuggestions({
      profile: store.profile,
      medicines: store.medicines,
      allergies: store.allergies,
      packChecks: store.packChecks,
      prescriptionScans: store.prescriptionScans,
      visits: store.visits,
      reminderEvents: store.reminderEvents,
    });
    const packCheckTips = tips.filter((t) => t.actionType === 'pack_check');
    expect(packCheckTips).toHaveLength(1);
    expect(packCheckTips[0]?.titleEn.toLowerCase()).toContain('carbamazepine');
  });

  it('runs AI assistant with honest offline fallback & Zod-validated JSON when no live key is set', async () => {
    const res = await runAiVisitAssistant({
      transcript: 'Tab Carbamazepine 200 mg SR 1-0-1 by Novartis. Follow up after 4 weeks.',
      allergies,
      language: 'en',
    });
    expect(res.engine).toBe('offline_rules_fallback');
    expect(res.validatedOk).toBe(true);
    expect(res.plainSummary.toLowerCase()).toContain('carbamazepine');
    expect(res.questionsToAskDoctor.length).toBeGreaterThan(0);
    expect(res.fallbackReason).toBeTruthy();
  });

  it('discloses Approach A + B/C models, dataset, limitations, and privacy safeguards', () => {
    expect(AI_DISCLOSURE.models.length).toBe(4);
    expect(AI_DISCLOSURE.approachLabelEn).toContain('Approach A');
    expect(AI_DISCLOSURE.approachLabelEn).toContain('Approach B/C');
    expect(AI_DISCLOSURE.limitationsEn.length).toBeGreaterThan(0);
    expect(AI_DISCLOSURE.privacyEn.length).toBeGreaterThan(0);
  });

  it('returns transparent unavailable fallback for Gemini Vision OCR when no session key is set', async () => {
    const res = await runGeminiVisionOcr({
      imageDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
      language: 'en',
    });
    expect(res.engine).toBe('unavailable');
    expect(res.lines).toHaveLength(0);
    expect(res.fallbackReason).toBeTruthy();
  });

  it('answers personal-record & disease queries with cited RAG chunks and safely abstains off-topic', async () => {
    const store = createEmptyStore('u-1', 'demo@example.com');
    store.medicines = buildDemoMedicines();
    store.allergies = allergies;

    // 1. Personal record citation (carbamazepine / methotrexate)
    const personal = await answerRagChatQuery({
      query: 'Why do I need to check the company for my carbamazepine?',
      store,
      lang: 'en',
    });
    expect(personal.abstained).toBe(false);
    expect(personal.citations.length).toBeGreaterThan(0);
    expect(personal.citations.some((c) => c.sourceType === 'my_record')).toBe(true);
    expect(personal.shouldSuggestDoctor).toBe(true);

    // 2. Disease / health guide RAG citation
    const guide = await answerRagChatQuery({
      query: 'Should I crush sustained release tablets or store them in humidity?',
      store,
      lang: 'en',
    });
    expect(guide.abstained).toBe(false);
    expect(guide.citations.some((c) => c.sourceType === 'health_guide')).toBe(true);

    // 3. Off-topic query MUST safely abstain without hallucinating!
    const offTopic = await answerRagChatQuery({
      query: 'Who won the cricket world cup match yesterday evening?',
      store,
      lang: 'en',
    });
    expect(offTopic.abstained).toBe(true);
    expect(offTopic.engine).toBe('rag_abstained');
    expect(offTopic.citations).toHaveLength(0);
    expect(offTopic.shouldSuggestDoctor).toBe(true);
  });
});
