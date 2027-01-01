import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Eye,
  FileText,
  Loader2,
  MessageCircle,
  ScanLine,
  ShieldAlert,
  Sparkles,
  Upload,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  evaluatePackCheck,
  getHighRiskEntry,
  normalizeStrength,
  PACK_RULE_VERSION,
  type FuzzyMedicineSuggestion,
} from '../lib/safety';
import { scanPrescriptionImage, type OcrLineOverlay } from '../lib/extractor';
import { preprocessPrescriptionImage, type PreprocessStats } from '../lib/imagePreprocess';
import { runGeminiVisionOcr } from '../lib/ai';
import type {
  Medicine,
  MedicineForm,
  PackCheckInput,
  PackCheckRecord,
  PrescriptionDraftMedicine,
  ReleaseType,
} from '../lib/schemas';
import { makeId } from '../lib/store';
import { AllergyBadge, ConfidenceBadge, PackResultBadge } from '../components/StatusBadge';
import { formatShortDateTime } from '../lib/time';

type DemoScenarioKey = 'exact_match' | 'different_company' | 'wrong_strength' | 'unreadable';
type SampleRxKind = 'clear' | 'shadowed' | 'high_risk';

const STEP_META: Record<PackCheckRecord['result'], { step: string; en: string; ne: string }> = {
  not_checked: { step: 'Step 1', en: 'Unconfirmed / unreadable / missing field', ne: 'अस्पष्ट वा नपढिने विवरण' },
  different_medicine: { step: 'Step 2', en: 'Generic mismatch or duplicate active brand', ne: 'फरक औषधि वा दोहोरिएको ब्रान्ड' },
  do_not_take: { step: 'Step 3', en: 'Strength or release type mismatch', ne: 'शक्ति वा रिलिज प्रकार फरक' },
  check_company: { step: 'Step 4', en: 'Same medicine, different company/brand', ne: 'उही औषधि, फरक कम्पनी/ब्रान्ड' },
  match: { step: 'Step 5', en: 'Verified exact match', ne: 'पूर्ण मिल्यो' },
};

/**
 * Generates 3 distinct synthetic clinic prescription PNGs via HTML5 Canvas:
 *  - 'clear': crisp printed line + faint slanted handwritten line (demonstrates <60% blanking)
 *  - 'shadowed': dim, low-contrast, diagonal-shadowed photo (dramatically rescued by CV preprocess!)
 *  - 'high_risk': Carbamazepine SR + Amoxil (triggers high-risk & penicillin allergy cues)
 */
async function buildSamplePrescriptionFile(kind: SampleRxKind): Promise<File | null> {
  const canvas = document.createElement('canvas');
  canvas.width = 960;
  canvas.height = 540;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  if (kind === 'shadowed') {
    // Dim uneven warm-gray phone-photo backdrop simulating poor clinic lighting + shadow
    const grad = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
    grad.addColorStop(0, '#9a9b95');
    grad.addColorStop(0.5, '#7e807b');
    grad.addColorStop(1, '#686a64');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Subtle diagonal phone shadow
    ctx.fillStyle = 'rgba(40, 42, 38, 0.24)';
    ctx.beginPath();
    ctx.moveTo(0, 260);
    ctx.lineTo(canvas.width, 80);
    ctx.lineTo(canvas.width, canvas.height);
    ctx.lineTo(0, canvas.height);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = 'rgba(26, 28, 30, 0.56)';
    ctx.font = 'bold 26px system-ui, -apple-system, sans-serif';
    ctx.fillText('Kathmandu Health Post', 52, 78);
    ctx.font = '15px system-ui, -apple-system, sans-serif';
    ctx.fillText('Dim Phone Photo Demo (try Enhanced / Otsu toggle!)', 52, 108);

    ctx.font = 'bold 34px Georgia, serif';
    ctx.fillText('Rx', 52, 186);

    ctx.fillStyle = 'rgba(22, 24, 28, 0.58)';
    ctx.font = '600 30px system-ui, -apple-system, sans-serif';
    ctx.fillText('Tab Cetamol 500 mg 1-1-1 for 3 days', 112, 232);

    ctx.fillStyle = 'rgba(22, 24, 28, 0.54)';
    ctx.font = '600 28px system-ui, -apple-system, sans-serif';
    ctx.fillText('Tab Thyronorm 50 mcg 1-0-0 OD', 112, 318);

    ctx.fillStyle = 'rgba(22, 24, 28, 0.56)';
    ctx.font = '500 24px system-ui, -apple-system, sans-serif';
    ctx.fillText('Follow up after 2 weeks', 112, 412);
  } else if (kind === 'high_risk') {
    ctx.fillStyle = '#fcfcfa';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 2;
    ctx.strokeRect(22, 22, canvas.width - 44, canvas.height - 44);
    ctx.fillStyle = '#0f766e';
    ctx.fillRect(22, 22, canvas.width - 44, 6);

    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 28px system-ui, -apple-system, sans-serif';
    ctx.fillText('Lalitpur Neuro & General Clinic', 52, 78);
    ctx.fillStyle = '#64748b';
    ctx.font = '16px system-ui, -apple-system, sans-serif';
    ctx.fillText('High-Risk & Allergy Demo Rx (Generated locally — not real patient data)', 52, 108);

    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(52, 130);
    ctx.lineTo(canvas.width - 52, 130);
    ctx.stroke();

    ctx.fillStyle = '#0f766e';
    ctx.font = 'bold 34px Georgia, serif';
    ctx.fillText('Rx', 52, 186);

    ctx.fillStyle = '#0f172a';
    ctx.font = '600 27px system-ui, -apple-system, sans-serif';
    ctx.fillText('Tab Carbamazepine 200 mg SR 1-0-1 for 30 days', 112, 232);
    ctx.fillText('Tab Amoxil 500 mg 1-0-1 for 5 days', 112, 318);
    ctx.font = '500 24px system-ui, -apple-system, sans-serif';
    ctx.fillText('Follow up after 4 weeks', 112, 412);

    ctx.fillStyle = '#94a3b8';
    ctx.font = '14px system-ui, -apple-system, sans-serif';
    ctx.fillText('SwasthyaSathi Demo · Check Penicillin allergy + High-Risk brand', 52, 492);
  } else {
    // 'clear'
    ctx.fillStyle = '#fcfcfa';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 2;
    ctx.strokeRect(22, 22, canvas.width - 44, canvas.height - 44);
    ctx.fillStyle = '#0f766e';
    ctx.fillRect(22, 22, canvas.width - 44, 6);

    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 28px system-ui, -apple-system, sans-serif';
    ctx.fillText('Patan Community Clinic', 52, 78);
    ctx.fillStyle = '#64748b';
    ctx.font = '16px system-ui, -apple-system, sans-serif';
    ctx.fillText('Demo Prescription Sample (Generated locally — not a real patient Rx)', 52, 108);

    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(52, 130);
    ctx.lineTo(canvas.width - 52, 130);
    ctx.stroke();

    ctx.fillStyle = '#0f766e';
    ctx.font = 'bold 34px Georgia, serif';
    ctx.fillText('Rx', 52, 186);

    ctx.fillStyle = '#0f172a';
    ctx.font = '600 30px system-ui, -apple-system, sans-serif';
    ctx.fillText('Tab Cetamol 500 mg 1-1-1 for 3 days', 112, 228);

    // Faint slightly slanted handwritten-style line to demonstrate low-confidence blanking
    ctx.save();
    ctx.translate(112, 318);
    ctx.rotate(-0.042);
    ctx.filter = 'blur(0.9px)';
    ctx.fillStyle = 'rgba(71, 85, 105, 0.34)';
    ctx.font = 'italic 27px Georgia, "Times New Roman", serif';
    ctx.fillText('Tab Amlodac 5 mg 1-0-0 morning', 0, 0);
    ctx.filter = 'none';
    ctx.strokeStyle = 'rgba(100, 116, 139, 0.22)';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(42, -6);
    ctx.bezierCurveTo(100, -14, 155, 6, 228, -9);
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = '#1e293b';
    ctx.font = '500 24px system-ui, -apple-system, sans-serif';
    ctx.fillText('Follow up after 1 week', 112, 412);

    ctx.fillStyle = '#94a3b8';
    ctx.font = '14px system-ui, -apple-system, sans-serif';
    ctx.fillText('SwasthyaSathi On-Device OCR Demo  ·  Unclear handwriting stays blank', 52, 492);
  }

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) return null;
  return new File([blob], `sample-rx-${kind}.png`, { type: 'image/png' });
}

export function ScanCheckView() {
  const {
    store,
    lang,
    tr,
    scanSubTab,
    setScanSubTab,
    packCheckMedicineId,
    recordPackCheck,
    savePrescriptionScan,
    openWhatsAppPrompt,
    toast,
    loadDemoMedicines,
  } = useApp();

  const activeMeds = store.medicines.filter((m) => m.status === 'active');

  // --- Pack Check state ---
  const [selectedMedId, setSelectedMedId] = useState<string>(packCheckMedicineId ?? activeMeds[0]?.id ?? '');
  const [confirmed, setConfirmed] = useState(false);
  const [readable, setReadable] = useState(true);
  const [packGeneric, setPackGeneric] = useState('');
  const [packBrand, setPackBrand] = useState('');
  const [packCompany, setPackCompany] = useState('');
  const [packStrength, setPackStrength] = useState('');
  const [packRelease, setPackRelease] = useState<ReleaseType>('immediate');
  const [packForm, setPackForm] = useState<MedicineForm>('tablet');
  const [showAdvancedPack, setShowAdvancedPack] = useState(false);
  const [activeScenario, setActiveScenario] = useState<DemoScenarioKey | null>(null);
  const [latestResult, setLatestResult] = useState<PackCheckRecord | null>(null);

  useEffect(() => {
    if (packCheckMedicineId) {
      setSelectedMedId(packCheckMedicineId);
    } else if (!selectedMedId && activeMeds[0]) {
      setSelectedMedId(activeMeds[0].id);
    }
  }, [packCheckMedicineId, activeMeds, selectedMedId]);

  const selectedMed = activeMeds.find((m) => m.id === selectedMedId) ?? null;
  const wrongStrengthValue =
    selectedMed && normalizeStrength(selectedMed.strength) === '400mg' ? '800 mg' : '400 mg';
  const wrongStrengthTag = wrongStrengthValue.replace(/\s+/g, '');

  function buildPackCheckKey(medId: string, pack: PackCheckInput): string {
    const day = new Date().toISOString().slice(0, 10);
    return [
      day,
      medId,
      pack.confirmed ? '1' : '0',
      pack.readable ? '1' : '0',
      (pack.genericName ?? '').trim().toLowerCase(),
      normalizeStrength(pack.strength),
      pack.releaseType ?? 'unknown',
      pack.form ?? 'unknown',
      (pack.brand ?? '').trim().toLowerCase(),
      (pack.company ?? '').trim().toLowerCase(),
    ].join('|');
  }

  function evaluateAndRecord(med: Medicine, packInput: PackCheckInput) {
    const evaluation = evaluatePackCheck(med, packInput, store.allergies, activeMeds);
    const idempotencyKey = buildPackCheckKey(med.id, packInput);
    const record: PackCheckRecord = {
      id: makeId(),
      medicineId: med.id,
      medicineName: `${med.genericName} ${med.strength}`,
      pack: packInput,
      result: evaluation.result,
      allergyCheck: evaluation.allergy.result,
      matchedAllergies: evaluation.allergy.matchedAllergies,
      sameMedicineDifferentCompany: evaluation.sameMedicineDifferentCompany,
      isHighRisk: evaluation.isHighRisk,
      ruleVersion: evaluation.ruleVersion,
      createdAt: new Date().toISOString(),
      idempotencyKey,
    };
    setLatestResult(record);
    recordPackCheck(record);
  }

  function applyDemoScenario(scenario: DemoScenarioKey) {
    if (!selectedMed) return;
    setActiveScenario(scenario);

    const altCompany =
      selectedMed.company?.toLowerCase().includes('deurali') ? 'Lomus' : 'Deurali-Janta';
    const wrongStrength = wrongStrengthValue;

    let packInput: PackCheckInput;
    if (scenario === 'exact_match') {
      packInput = {
        confirmed: true,
        readable: true,
        genericName: selectedMed.genericName,
        strength: selectedMed.strength,
        releaseType: selectedMed.releaseType,
        form: selectedMed.form,
        brand: selectedMed.brand ?? null,
        company: selectedMed.company ?? null,
      };
    } else if (scenario === 'different_company') {
      packInput = {
        confirmed: true,
        readable: true,
        genericName: selectedMed.genericName,
        strength: selectedMed.strength,
        releaseType: selectedMed.releaseType,
        form: selectedMed.form,
        brand: selectedMed.brand ?? null,
        company: altCompany,
      };
    } else if (scenario === 'wrong_strength') {
      packInput = {
        confirmed: true,
        readable: true,
        genericName: selectedMed.genericName,
        strength: wrongStrength,
        releaseType: selectedMed.releaseType,
        form: selectedMed.form,
        brand: selectedMed.brand ?? null,
        company: selectedMed.company ?? null,
      };
    } else {
      packInput = {
        confirmed: true,
        readable: false,
        genericName: selectedMed.genericName,
        strength: selectedMed.strength,
        releaseType: selectedMed.releaseType,
        form: selectedMed.form,
        brand: selectedMed.brand ?? null,
        company: selectedMed.company ?? null,
      };
    }

    setPackGeneric(packInput.genericName ?? '');
    setPackStrength(packInput.strength ?? '');
    setPackBrand(packInput.brand ?? '');
    setPackCompany(packInput.company ?? '');
    setPackRelease(packInput.releaseType ?? 'unknown');
    setPackForm(packInput.form ?? 'unknown');
    setReadable(packInput.readable);
    setConfirmed(packInput.confirmed);
    evaluateAndRecord(selectedMed, packInput);
  }

  function runCheck(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedMed) return;
    setActiveScenario(null);
    const packInput: PackCheckInput = {
      confirmed,
      readable,
      genericName: packGeneric.trim() || null,
      strength: packStrength.trim() || null,
      releaseType: packRelease,
      form: packForm,
      brand: packBrand.trim() || null,
      company: packCompany.trim() || null,
    };
    evaluateAndRecord(selectedMed, packInput);
  }

  // --- Prescription OCR + CV Preprocessing state ---
  const [rxFile, setRxFile] = useState<File | null>(null);
  const [originalDataUrl, setOriginalDataUrl] = useState<string | null>(null);
  const [processedDataUrl, setProcessedDataUrl] = useState<string | null>(null);
  const [processedBlob, setProcessedBlob] = useState<Blob | null>(null);
  const [cvStats, setCvStats] = useState<PreprocessStats | null>(null);
  const [cvDims, setCvDims] = useState<{ width: number; height: number } | null>(null);
  const [useEnhancedView, setUseEnhancedView] = useState(true);
  const [binarizeEnabled, setBinarizeEnabled] = useState(false);

  const [ocrBusy, setOcrBusy] = useState(false);
  const [visionBusy, setVisionBusy] = useState(false);
  const [visionNotice, setVisionNotice] = useState<string | null>(null);
  const [ocrProgress, setOcrProgress] = useState(0);
  const [ocrRawText, setOcrRawText] = useState('');
  const [ocrOverall, setOcrOverall] = useState(0);
  const [ocrCompleted, setOcrCompleted] = useState(false);
  const [isGeneratedSample, setIsGeneratedSample] = useState(false);
  const [draftMeds, setDraftMeds] = useState<PrescriptionDraftMedicine[]>([]);
  const [suggestionsById, setSuggestionsById] = useState<Record<string, FuzzyMedicineSuggestion[]>>({});
  const [lineOverlays, setLineOverlays] = useState<OcrLineOverlay[]>([]);
  const [highlightedMedId, setHighlightedMedId] = useState<string | null>(null);
  const [rxWarningSigns, setRxWarningSigns] = useState<string[]>([]);
  const [rxFollowUp, setRxFollowUp] = useState<string | null>(null);
  const [rxHumanConfirmed, setRxHumanConfirmed] = useState(false);
  const draftRowRefs = useRef<Record<string, HTMLDivElement | null>>({});

  async function prepareCvImage(file: File, binarize: boolean) {
    const cv = await preprocessPrescriptionImage(file, {
      sharpen: true,
      binarize,
    });
    setOriginalDataUrl(cv.originalDataUrl);
    setProcessedDataUrl(cv.processedDataUrl);
    setProcessedBlob(cv.processedBlob);
    setCvStats(cv.stats);
    setCvDims({ width: cv.width, height: cv.height });
    return cv;
  }

  async function handleRxFile(file: File | null, generated = false, defaultBinarize = false) {
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      toast(lang === 'ne' ? 'JPG, PNG वा WebP फोटो मात्र छान्नुस्' : 'Choose a JPG, PNG, or WebP image', 'warning');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      toast(lang === 'ne' ? 'फोटो १० MB भन्दा सानो हुनुपर्छ' : 'Image must be under 10 MB', 'warning');
      return;
    }
    setRxFile(file);
    setIsGeneratedSample(generated);
    setBinarizeEnabled(defaultBinarize);
    setUseEnhancedView(true);
    setDraftMeds([]);
    setSuggestionsById({});
    setLineOverlays([]);
    setHighlightedMedId(null);
    setOcrRawText('');
    setOcrOverall(0);
    setOcrCompleted(false);
    setVisionNotice(null);
    setRxHumanConfirmed(false);
    try {
      await prepareCvImage(file, defaultBinarize);
    } catch {
      toast(lang === 'ne' ? 'फोटो तयार गर्न सकिएन' : 'Could not preprocess image', 'danger');
    }
  }

  async function handleToggleBinarize(nextBinarize: boolean) {
    setBinarizeEnabled(nextBinarize);
    if (!rxFile) return;
    try {
      const cv = await prepareCvImage(rxFile, nextBinarize);
      setUseEnhancedView(true);
      if (ocrCompleted) {
        await runOcr(cv.processedBlob, { width: cv.width, height: cv.height });
      }
    } catch {
      toast(lang === 'ne' ? 'Binarize असफल भयो' : 'Could not apply Otsu binarization', 'danger');
    }
  }

  async function runOcr(targetBlob?: Blob, dims?: { width: number; height: number }) {
    const scanTarget = targetBlob ?? (useEnhancedView && processedBlob ? processedBlob : rxFile);
    if (!scanTarget) return;
    const scanDims = dims ?? cvDims ?? undefined;
    setOcrBusy(true);
    setOcrProgress(0);
    setOcrCompleted(false);
    setVisionNotice(null);
    try {
      const output = await scanPrescriptionImage(scanTarget, setOcrProgress, scanDims);
      setOcrRawText(output.rawText);
      setOcrOverall(output.overallConfidence);
      setDraftMeds(output.medicines);
      setSuggestionsById(output.suggestionsById);
      setLineOverlays(output.lineOverlays);
      setRxWarningSigns(output.warningSigns);
      setRxFollowUp(output.followUp);
      setOcrCompleted(true);
      if (output.medicines.length === 0) {
        toast(
          lang === 'ne'
            ? 'स्पष्ट औषधि पंक्ति भेटिएन — अनुमान गरिएन। Enhanced/Otsu प्रयास गर्नुस् वा डाक्टरलाई सोध्नुस्।'
            : 'No clear medicine lines read — nothing guessed. Try Enhanced/Otsu or ask doctor.',
          'warning',
        );
      }
    } catch {
      toast(lang === 'ne' ? 'फोटो पढ्न सकिएन' : 'Could not read image on this device', 'danger');
    } finally {
      setOcrBusy(false);
    }
  }

  async function handleRunGeminiVision() {
    const dataUrl = useEnhancedView && processedDataUrl ? processedDataUrl : originalDataUrl;
    if (!dataUrl || visionBusy) return;
    setVisionBusy(true);
    setVisionNotice(null);
    try {
      const res = await runGeminiVisionOcr({ imageDataUrl: dataUrl, language: lang });
      if (res.engine === 'unavailable') {
        setVisionNotice(res.fallbackReason ?? 'Vision API unavailable — use on-device OCR.');
        return;
      }
      const mapped: PrescriptionDraftMedicine[] = res.lines.map((l) => {
        const band: 'high' | 'medium' | 'low' =
          l.confidence >= 85 ? 'high' : l.confidence >= 60 ? 'medium' : 'low';
        const mk = (v: string | null) => ({
          value: l.confidence >= 60 && v ? v : null,
          confidence: Math.round(l.confidence),
          band: !v ? ('missing' as const) : band,
        });
        return {
          id: makeId(),
          genericName: mk(l.genericName),
          brand: mk(l.brand),
          company: mk(l.company),
          strength: mk(l.strength),
          releaseType: mk(null),
          form: mk(null),
          dose: mk(l.dose),
          frequency: mk(null),
          durationDays: mk(l.durationDays),
          rawLine: l.rawLine,
        };
      });
      setDraftMeds(mapped);
      setLineOverlays([]);
      setSuggestionsById({});
      setRxFollowUp(res.followUp);
      setOcrRawText(res.rawOutput ?? '');
      setOcrOverall(
        res.lines.length > 0
          ? Math.round(res.lines.reduce((s, x) => s + x.confidence, 0) / res.lines.length)
          : 0,
      );
      setOcrCompleted(true);
      toast(
        lang === 'ne'
          ? `Gemini Vision (${res.latencyMs}ms) — मानवीय जाँच बाँकी`
          : `Gemini Vision OCR finished (${res.latencyMs}ms) — human check required`,
        'success',
      );
    } finally {
      setVisionBusy(false);
    }
  }

  async function handleGenerateSampleRx(kind: SampleRxKind) {
    if (ocrBusy || visionBusy) return;
    const sampleFile = await buildSamplePrescriptionFile(kind);
    if (!sampleFile) {
      toast(lang === 'ne' ? 'नमुना फोटो बनाउन सकिएन' : 'Could not generate sample prescription image', 'danger');
      return;
    }
    // Default to Auto-Contrast + Unsharp Mask (binarize toggled on optionally via Adaptive Binarize)
    const useAdaptive = false;
    setRxFile(sampleFile);
    setIsGeneratedSample(true);
    setBinarizeEnabled(useAdaptive);
    setUseEnhancedView(true);
    setDraftMeds([]);
    setSuggestionsById({});
    setLineOverlays([]);
    setHighlightedMedId(null);
    setOcrRawText('');
    setOcrOverall(0);
    setOcrCompleted(false);
    setVisionNotice(null);
    setRxHumanConfirmed(false);
    try {
      const cv = await prepareCvImage(sampleFile, useAdaptive);
      await runOcr(cv.processedBlob, { width: cv.width, height: cv.height });
    } catch {
      toast(lang === 'ne' ? 'नमुना OCR असफल भयो' : 'Could not run OCR on sample', 'danger');
    }
  }

  function applyFuzzySuggestion(medId: string, suggestion: FuzzyMedicineSuggestion) {
    // STRICT SAFETY INVARIANT: called ONLY on explicit human tap of a "Did you mean?" chip!
    // Leaves `company` untouched because the chip only previews brand + generic and company
    // was not read from the photo (protecting the company-change check invariant).
    setDraftMeds((prev) =>
      prev.map((m) =>
        m.id === medId
          ? {
              ...m,
              genericName: { value: suggestion.entry.genericName, confidence: 100, band: 'high' },
              brand: { value: suggestion.entry.brand, confidence: 100, band: 'high' },
            }
          : m,
      ),
    );
    toast(
      lang === 'ne'
        ? `${suggestion.entry.brand} (${suggestion.entry.genericName}) छानियो — कम्पनी र शक्ति फोटोसँग मिलाउनुस्`
        : `Selected ${suggestion.entry.brand} (${suggestion.entry.genericName}) — verify strength & company on photo`,
      'info',
    );
  }

  function updateDraftField(
    medId: string,
    field: 'genericName' | 'brand' | 'company' | 'strength' | 'dose' | 'durationDays',
    val: string,
  ) {
    setDraftMeds((prev) =>
      prev.map((m) =>
        m.id === medId
          ? {
              ...m,
              [field]: { ...m[field], value: val || null, band: val ? 'high' : 'missing', confidence: val ? 100 : 0 },
            }
          : m,
      ),
    );
  }

  function focusDraftRow(medId: string) {
    setHighlightedMedId(medId);
    draftRowRefs.current[medId]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    window.setTimeout(() => setHighlightedMedId((curr) => (curr === medId ? null : curr)), 2000);
  }

  function handleSaveConfirmedRx() {
    if (!rxHumanConfirmed || draftMeds.length === 0) return;
    const now = new Date().toISOString();
    const confirmedMeds: Medicine[] = draftMeds
      .filter((d) => d.genericName.value && d.strength.value)
      .map((d) => ({
        id: makeId(),
        visitId: null,
        genericName: d.genericName.value!.toLowerCase(),
        strength: d.strength.value!,
        releaseType: (['immediate', 'sustained', 'extended', 'delayed'].includes(d.releaseType.value ?? '')
          ? d.releaseType.value
          : 'unknown') as ReleaseType,
        form: (['tablet', 'capsule', 'syrup', 'injection', 'drops', 'inhaler', 'cream', 'powder'].includes(d.form.value ?? '')
          ? d.form.value
          : 'unknown') as MedicineForm,
        brand: d.brand.value,
        company: d.company.value,
        purpose: null,
        dose: d.dose.value ?? 'Confirm dose',
        schedule: {
          times: d.frequency.value
            ? d.frequency.value
                .split(',')
                .map((x) => x.trim())
                .filter((x) => /^\d{2}:\d{2}$/.test(x))
            : ['08:00'],
          days: 'daily',
        },
        durationDays: d.durationDays.value ? Number(d.durationDays.value) || null : null,
        sideEffects: [],
        ingredients: [d.genericName.value!.toLowerCase()],
        source: 'prescription_confirmed',
        needsDoctorCheck: ocrOverall < 85 || draftMeds.some((m) => m.genericName.band !== 'high' || m.strength.band !== 'high'),
        status: 'active',
        createdAt: now,
        updatedAt: now,
      }));

    if (confirmedMeds.length === 0) {
      toast(lang === 'ne' ? 'कम्तिमा जेनेरिक नाम र शक्ति भर्नुस्' : 'Fill generic name and strength first', 'warning');
      return;
    }

    savePrescriptionScan(
      {
        id: makeId(),
        fileName: rxFile?.name ?? 'prescription',
        rawText: ocrRawText,
        overallConfidence: ocrOverall,
        medicines: draftMeds,
        warningSigns: rxWarningSigns,
        followUp: rxFollowUp,
        status: 'confirmed_with_flag',
        createdAt: now,
      },
      confirmedMeds,
    );
    toast(
      lang === 'ne'
        ? `${confirmedMeds.length} औषधि "डाक्टर जाँच बाँकी" चिन्हसहित राखियो`
        : `Saved ${confirmedMeds.length} meds (flagged for doctor check if uncertain)`,
      'success',
    );
    setDraftMeds([]);
    setSuggestionsById({});
    setLineOverlays([]);
    setRxFile(null);
    setOriginalDataUrl(null);
    setProcessedDataUrl(null);
    setProcessedBlob(null);
    setCvStats(null);
    setOcrCompleted(false);
    setIsGeneratedSample(false);
    setRxHumanConfirmed(false);
  }

  const scenarios: { key: DemoScenarioKey; labelEn: string; labelNe: string }[] = [
    { key: 'exact_match', labelEn: 'Exact match', labelNe: 'पूर्ण मिल्यो' },
    { key: 'different_company', labelEn: 'Different company', labelNe: 'फरक कम्पनी' },
    { key: 'wrong_strength', labelEn: `Wrong strength ${wrongStrengthTag}`, labelNe: `गलत शक्ति ${wrongStrengthTag}` },
    { key: 'unreadable', labelEn: 'Unreadable label', labelNe: 'नपढिने लेबल' },
  ];

  const sampleButtons: { kind: SampleRxKind; labelEn: string; labelNe: string; descEn: string; descNe: string }[] = [
    {
      kind: 'clear',
      labelEn: 'Clear Rx',
      labelNe: 'स्पष्ट पुर्जा',
      descEn: 'Print + faint line',
      descNe: 'स्पष्ट + अस्पष्ट',
    },
    {
      kind: 'shadowed',
      labelEn: 'Dim Photo',
      labelNe: 'अँध्यारो फोटो',
      descEn: 'Shadow rescue',
      descNe: 'CV सुधार जाँच',
    },
    {
      kind: 'high_risk',
      labelEn: 'High-Risk Rx',
      labelNe: 'उच्च जोखिम',
      descEn: 'Allergy + SR',
      descNe: 'एलर्जी + SR',
    },
  ];

  const displayedPreviewUrl = useEnhancedView && processedDataUrl ? processedDataUrl : originalDataUrl;

  return (
    <div className="space-y-5">
      {/* Sub-tab switch */}
      <div className="flex items-center justify-between gap-3">
        <div className="inline-flex rounded-full border border-slate-200/80 bg-slate-100/80 p-1">
          <button
            type="button"
            onClick={() => setScanSubTab('pack')}
            className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold transition ${
              scanSubTab === 'pack' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-500 hover:text-slate-700'
            }`}
          >
            <CheckCircle2 className="h-3.5 w-3.5" />
            {tr('tabPackCheck')}
          </button>
          <button
            type="button"
            onClick={() => setScanSubTab('ocr')}
            className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold transition ${
              scanSubTab === 'ocr' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-500 hover:text-slate-700'
            }`}
          >
            <ScanLine className="h-3.5 w-3.5" />
            {tr('tabScanRx')}
          </button>
        </div>
        <span className="text-[10px] font-medium text-slate-400">Rules v{PACK_RULE_VERSION}</span>
      </div>

      {/* --- TAB 1: 5-STEP PHARMACY PACK CHECK --- */}
      {scanSubTab === 'pack' && (
        <div className="space-y-4">
          {activeMeds.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center">
              <p className="text-sm text-slate-500">{tr('emptyMeds')}</p>
              <button
                type="button"
                onClick={loadDemoMedicines}
                className="mt-4 rounded-full bg-teal-700 px-4 py-2 text-xs font-semibold text-white transition hover:bg-teal-800"
              >
                {tr('addSampleData')}
              </button>
            </div>
          ) : (
            <form
              onSubmit={runCheck}
              className="space-y-4 rounded-2xl border border-slate-200/75 bg-white p-5"
            >
              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-600">{tr('packSelectMed')}</label>
                <select
                  value={selectedMedId}
                  onChange={(e) => {
                    setSelectedMedId(e.target.value);
                    setActiveScenario(null);
                    setLatestResult(null);
                  }}
                  className="w-full rounded-xl border border-slate-200/80 bg-slate-50/70 px-3.5 py-2.5 text-sm font-medium text-slate-900 focus:border-teal-600 focus:bg-white focus:outline-none"
                >
                  {activeMeds.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.genericName} {m.strength} ({m.releaseType}) {m.company ? `· ${m.company}` : ''}
                    </option>
                  ))}
                </select>
              </div>

              {/* 1-tap Demo Scenario Pills */}
              <div className="space-y-1.5">
                <p className="text-[11px] font-medium text-slate-500">
                  {lang === 'ne' ? '१-ट्याप नमुना जाँच (Demo):' : 'Try a 1-tap demo scenario:'}
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {scenarios.map((sc) => {
                    const isActive = activeScenario === sc.key;
                    return (
                      <button
                        key={sc.key}
                        type="button"
                        onClick={() => applyDemoScenario(sc.key)}
                        className={`rounded-full border px-3 py-1.5 text-xs font-medium transition active:scale-[0.985] ${
                          isActive
                            ? 'border-teal-700 bg-teal-700 text-white'
                            : 'border-slate-200/80 bg-slate-50/70 text-slate-700 hover:border-teal-300 hover:bg-teal-50/40'
                        }`}
                      >
                        {lang === 'ne' ? sc.labelNe : sc.labelEn}
                      </button>
                    );
                  })}
                </div>
              </div>

              {selectedMed && getHighRiskEntry(selectedMed.genericName) && (
                <div className="flex items-start gap-2 rounded-xl border border-amber-200/80 bg-amber-50/70 px-3.5 py-2.5 text-xs text-amber-900">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                  <span>
                    <strong className="font-semibold">{tr('highRiskBadge')}:</strong>{' '}
                    {lang === 'ne'
                      ? getHighRiskEntry(selectedMed.genericName)?.riskNoteNe
                      : getHighRiskEntry(selectedMed.genericName)?.riskNoteEn}
                  </span>
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-500">
                    {lang === 'ne' ? 'प्याकको जेनेरिक नाम' : 'Generic on pack'}
                  </label>
                  <input
                    value={packGeneric}
                    onChange={(e) => {
                      setPackGeneric(e.target.value);
                      setActiveScenario(null);
                    }}
                    placeholder="e.g. carbamazepine"
                    className="w-full rounded-xl border border-slate-200/80 bg-slate-50/60 px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:bg-white focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-500">
                    {tr('strengthLabel')}
                  </label>
                  <input
                    value={packStrength}
                    onChange={(e) => {
                      setPackStrength(e.target.value);
                      setActiveScenario(null);
                    }}
                    placeholder="e.g. 200 mg"
                    className="w-full rounded-xl border border-slate-200/80 bg-slate-50/60 px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:bg-white focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-500">
                    {tr('companyLabel')}
                  </label>
                  <input
                    value={packCompany}
                    onChange={(e) => {
                      setPackCompany(e.target.value);
                      setActiveScenario(null);
                    }}
                    placeholder="e.g. Novartis"
                    className="w-full rounded-xl border border-slate-200/80 bg-slate-50/60 px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:bg-white focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-500">
                    {tr('brandLabel')}
                  </label>
                  <input
                    value={packBrand}
                    onChange={(e) => {
                      setPackBrand(e.target.value);
                      setActiveScenario(null);
                    }}
                    placeholder="e.g. Tegrital CR"
                    className="w-full rounded-xl border border-slate-200/80 bg-slate-50/60 px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:bg-white focus:outline-none"
                  />
                </div>
              </div>

              <div className="rounded-xl border border-slate-200/70 bg-slate-50/40">
                <button
                  type="button"
                  onClick={() => setShowAdvancedPack((v) => !v)}
                  className="flex w-full items-center justify-between px-3.5 py-2.5 text-xs font-medium text-slate-600 hover:text-slate-900"
                >
                  <span>{lang === 'ne' ? 'रिलिज प्रकार र स्वरूप' : 'Release type & form'}</span>
                  <span className="inline-flex items-center gap-2">
                    <span className="rounded-full border border-slate-200/80 bg-white px-2 py-0.5 text-[11px] text-slate-600">
                      {packRelease} · {packForm}
                    </span>
                    {showAdvancedPack ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                  </span>
                </button>
                {showAdvancedPack && (
                  <div className="grid grid-cols-1 gap-3 border-t border-slate-200/70 p-3.5 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-slate-500">{tr('releaseLabel')}</label>
                      <select
                        value={packRelease}
                        onChange={(e) => {
                          setPackRelease(e.target.value as ReleaseType);
                          setActiveScenario(null);
                        }}
                        className="w-full rounded-xl border border-slate-200/80 bg-white px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
                      >
                        <option value="immediate">Immediate release</option>
                        <option value="sustained">Sustained (SR/CR)</option>
                        <option value="extended">Extended (ER/XR)</option>
                        <option value="delayed">Delayed (DR/EC)</option>
                        <option value="unknown">Unknown / unclear</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-slate-500">
                        {lang === 'ne' ? 'स्वरूप' : 'Form'}
                      </label>
                      <select
                        value={packForm}
                        onChange={(e) => {
                          setPackForm(e.target.value as MedicineForm);
                          setActiveScenario(null);
                        }}
                        className="w-full rounded-xl border border-slate-200/80 bg-white px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
                      >
                        {['tablet', 'capsule', 'syrup', 'injection', 'drops', 'inhaler', 'cream', 'powder', 'other', 'unknown'].map((f) => (
                          <option key={f} value={f}>
                            {f}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}
              </div>

              <div className="space-y-2 border-t border-slate-100 pt-3">
                <label className="flex cursor-pointer items-center gap-2.5 text-xs font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={readable}
                    onChange={(e) => {
                      setReadable(e.target.checked);
                      setActiveScenario(null);
                    }}
                    className="h-4 w-4 rounded border-slate-300 text-teal-700"
                  />
                  {tr('packReadableToggle')}
                </label>
                <label className="flex cursor-pointer items-center gap-2.5 text-xs font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={confirmed}
                    onChange={(e) => {
                      setConfirmed(e.target.checked);
                      setActiveScenario(null);
                    }}
                    className="h-4 w-4 rounded border-slate-300 text-teal-700"
                  />
                  {tr('packConfirmToggle')}
                </label>
              </div>

              <button
                type="submit"
                className="w-full rounded-xl bg-teal-700 py-3 text-sm font-semibold text-white transition hover:bg-teal-800 active:scale-[0.99]"
              >
                {tr('runPackCheck')}
              </button>
            </form>
          )}

          {latestResult && (
            <div
              className={`space-y-3 rounded-2xl border p-5 ${
                latestResult.result === 'match'
                  ? 'border-emerald-200 bg-emerald-50/60'
                  : latestResult.result === 'check_company'
                    ? 'border-amber-200 bg-amber-50/70'
                    : latestResult.result === 'not_checked'
                      ? 'border-slate-200 bg-slate-100/70'
                      : 'border-rose-200 bg-rose-50/70'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <PackResultBadge result={latestResult.result} lang={lang} />
                  <span className="rounded-full border border-slate-200/70 bg-white/80 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                    {STEP_META[latestResult.result].step} ·{' '}
                    {lang === 'ne' ? STEP_META[latestResult.result].ne : STEP_META[latestResult.result].en}
                  </span>
                </div>
                <AllergyBadge result={latestResult.allergyCheck} lang={lang} />
              </div>

              <p className="text-sm leading-relaxed font-medium text-slate-800">
                {tr(`pack_${latestResult.result}_desc` as Parameters<typeof tr>[0])}
              </p>

              {latestResult.sameMedicineDifferentCompany && (
                <div className="flex items-start gap-2 rounded-xl border border-amber-200/80 bg-white/90 p-3 text-xs text-amber-950">
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  <span>
                    {lang === 'ne'
                      ? `कम्पनी/ब्रान्ड फरक भेटियो (${selectedMed?.company ?? '—'} → ${latestResult.pack.company ?? 'अज्ञात'})।`
                      : `Company/brand changed (${selectedMed?.company ?? '—'} → ${latestResult.pack.company ?? 'unknown'}).`}
                  </span>
                </div>
              )}

              {latestResult.allergyCheck === 'conflict' && (
                <p className="text-xs font-semibold text-rose-800">
                  {tr('allergyConflict')}: {latestResult.matchedAllergies.join(', ')}
                </p>
              )}

              <p className="text-[11px] text-slate-500">{tr('allergyNote')}</p>

              {latestResult.result !== 'match' && (
                <button
                  type="button"
                  onClick={() =>
                    openWhatsAppPrompt({
                      reason: latestResult.allergyCheck === 'conflict' ? 'allergy_conflict' : 'pack_warning',
                      shortSummary: `${latestResult.medicineName} → ${latestResult.result} (${latestResult.pack.company ?? 'unknown company'})`,
                    })
                  }
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-emerald-800"
                >
                  <MessageCircle className="h-4 w-4" />
                  {tr('askDoctorWa')}
                </button>
              )}
            </div>
          )}

          {store.packChecks.length > 0 && (
            <section className="space-y-2.5 rounded-2xl border border-slate-200/75 bg-white p-5">
              <h3 className="text-xs font-semibold text-slate-700">{tr('recentChecks')}</h3>
              {store.packChecks.slice(0, 5).map((chk) => (
                <div
                  key={chk.id}
                  className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5 first:border-t-0 first:pt-0"
                >
                  <div>
                    <p className="text-xs font-semibold capitalize text-slate-800">{chk.medicineName}</p>
                    <p className="text-[11px] text-slate-400">
                      {chk.pack.company ?? '—'} · {formatShortDateTime(chk.createdAt, lang)}
                    </p>
                  </div>
                  <PackResultBadge result={chk.result} lang={lang} />
                </div>
              ))}
            </section>
          )}
        </div>
      )}

      {/* --- TAB 2: CV-ENHANCED PRESCRIPTION OCR + BOUNDING BOXES + FUZZY CHIPS --- */}
      {scanSubTab === 'ocr' && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-amber-200/75 bg-amber-50/60 p-3.5 text-xs leading-relaxed text-amber-950">
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
              <span>{tr('rxHonestNote')}</span>
            </div>
          </div>

          <div className="space-y-4 rounded-2xl border border-slate-200/75 bg-white p-5">
            <label className="flex cursor-pointer flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-slate-50/60 px-4 py-6 text-center transition hover:border-teal-500 hover:bg-teal-50/20">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200/70 bg-white text-teal-700">
                <Camera className="h-5 w-5" />
              </div>
              <p className="mt-2.5 text-sm font-semibold text-slate-800">{tr('rxUploadTitle')}</p>
              <p className="mt-0.5 text-xs text-slate-500">
                JPG, PNG, WebP · Auto-contrast CV preprocessing + On-device Tesseract.js LSTM OCR
              </p>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                capture="environment"
                className="hidden"
                onChange={(e) => void handleRxFile(e.target.files?.[0] ?? null, false, false)}
              />
            </label>

            {/* 3 crisp synthetic demo prescriptions */}
            <div className="space-y-1.5">
              <p className="text-[11px] font-medium text-slate-500">
                {lang === 'ne' ? '१-ट्याप नमुना पुर्जा (असली CV + OCR चल्छ):' : 'Generate sample prescription (runs real CV + OCR live):'}
              </p>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {sampleButtons.map((btn) => (
                  <button
                    key={btn.kind}
                    type="button"
                    disabled={ocrBusy || visionBusy}
                    onClick={() => void handleGenerateSampleRx(btn.kind)}
                    className="flex items-start gap-2.5 rounded-xl border border-teal-200/80 bg-teal-50/40 p-3 text-left transition hover:border-teal-400 hover:bg-teal-50 active:scale-[0.985] disabled:opacity-55"
                  >
                    <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-teal-700 text-white">
                      <FileText className="h-3.5 w-3.5" />
                    </div>
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-teal-950">
                        {lang === 'ne' ? btn.labelNe : btn.labelEn}
                      </p>
                      <p className="truncate text-[10px] text-teal-800/70">
                        {lang === 'ne' ? btn.descNe : btn.descEn}
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            </div>

            {/* Live progress bar */}
            {ocrBusy && (
              <div className="space-y-1.5 rounded-xl border border-teal-200/70 bg-teal-50/40 p-3">
                <div className="flex items-center justify-between text-xs font-medium text-teal-900">
                  <span className="inline-flex items-center gap-1.5">
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-teal-700" />
                    {tr('rxScanning')}
                  </span>
                  <span className="tabular-nums">{ocrProgress}%</span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-teal-100">
                  <div
                    className="h-full rounded-full bg-teal-700 transition-all duration-150"
                    style={{ width: `${ocrProgress}%` }}
                  />
                </div>
              </div>
            )}

            {/* Preview with Before/After toggle + Color-Coded Bounding Box Overlay */}
            {displayedPreviewUrl && (
              <div className="space-y-3 border-t border-slate-100 pt-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="inline-flex rounded-full border border-slate-200/80 bg-slate-100/80 p-0.5">
                    <button
                      type="button"
                      onClick={() => setUseEnhancedView(false)}
                      className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-[11px] font-semibold transition ${
                        !useEnhancedView ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-500'
                      }`}
                    >
                      <Eye className="h-3 w-3" />
                      Original
                    </button>
                    <button
                      type="button"
                      onClick={() => setUseEnhancedView(true)}
                      className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-[11px] font-semibold transition ${
                        useEnhancedView ? 'bg-white text-teal-800 shadow-2xs' : 'text-slate-500'
                      }`}
                    >
                      <Sparkles className="h-3 w-3" />
                      CV Enhanced
                    </button>
                  </div>

                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-medium text-slate-700">
                    <input
                      type="checkbox"
                      checked={binarizeEnabled}
                      disabled={ocrBusy}
                      onChange={(e) => void handleToggleBinarize(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-slate-300 text-teal-700"
                    />
                    <span>Adaptive Binarize</span>
                  </label>
                </div>

                {cvStats && (
                  <div className="flex flex-wrap gap-1.5 text-[10px] font-medium text-slate-600">
                    <span className="rounded-full border border-slate-200/80 bg-slate-50 px-2.5 py-0.5 tabular-nums">
                      Brightness: {cvStats.meanBrightness}/255
                    </span>
                    <span className="rounded-full border border-teal-200/80 bg-teal-50/70 px-2.5 py-0.5 tabular-nums text-teal-800">
                      Contrast boost: +{cvStats.contrastBoostPct}%
                    </span>
                    {cvStats.binarized && cvStats.otsuThreshold !== null && (
                      <span className="rounded-full border border-slate-200/80 bg-slate-50 px-2.5 py-0.5 tabular-nums">
                        Otsu threshold: {cvStats.otsuThreshold}
                      </span>
                    )}
                  </div>
                )}

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="overflow-hidden rounded-xl border border-slate-200/80 bg-slate-50">
                    {/* Relative wrapper for exact bounding box overlays */}
                    <div className="relative w-full">
                      <img
                        src={displayedPreviewUrl}
                        alt="Prescription preview"
                        className="block h-auto w-full"
                      />
                      {cvDims &&
                        lineOverlays.map((ov) => {
                          const left = `${(ov.bbox.x0 / cvDims.width) * 100}%`;
                          const top = `${(ov.bbox.y0 / cvDims.height) * 100}%`;
                          const width = `${Math.max(2, ((ov.bbox.x1 - ov.bbox.x0) / cvDims.width) * 100)}%`;
                          const height = `${Math.max(3, ((ov.bbox.y1 - ov.bbox.y0) / cvDims.height) * 100)}%`;
                          const colorCls =
                            ov.band === 'high'
                              ? 'border-emerald-500 bg-emerald-400/15 hover:bg-emerald-400/25'
                              : ov.band === 'medium'
                                ? 'border-amber-500 bg-amber-400/15 hover:bg-amber-400/25'
                                : 'border-rose-500 bg-rose-400/15 hover:bg-rose-400/25';
                          return (
                            <button
                              key={ov.medicineId}
                              type="button"
                              onClick={() => focusDraftRow(ov.medicineId)}
                              title={`${ov.rawLine} (${ov.confidence}%)`}
                              style={{ left, top, width, height }}
                              className={`absolute rounded-[3px] border-2 transition ${colorCls} ${
                                highlightedMedId === ov.medicineId ? 'ring-2 ring-teal-700' : ''
                              }`}
                              aria-label={`Highlight OCR line: ${ov.rawLine}`}
                            />
                          );
                        })}
                    </div>
                    {isGeneratedSample && (
                      <p className="border-t border-slate-200/70 bg-white px-3 py-1.5 text-[10px] text-slate-500">
                        {lang === 'ne'
                          ? 'HTML5 Canvas नमुना · क्लिक योग्य बक्ससहित असली Tesseract.js OCR'
                          : 'Canvas demo · click colored OCR bounding boxes to jump to extracted fields'}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-col justify-between gap-3">
                    <div>
                      <p className="truncate text-xs font-semibold text-slate-700">{rxFile?.name}</p>
                      {ocrOverall > 0 && (
                        <p className="mt-1 text-xs text-slate-500">
                          {lang === 'ne' ? 'समग्र OCR विश्वास:' : 'Overall OCR confidence:'}{' '}
                          <strong className="tabular-nums text-slate-900">{ocrOverall}%</strong>
                        </p>
                      )}
                      {lineOverlays.length > 0 && (
                        <div className="mt-1.5 flex flex-wrap gap-2 text-[10px] text-slate-500">
                          <span className="inline-flex items-center gap-1">
                            <span className="h-2 w-2 rounded-xs bg-emerald-500" /> ≥85%
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <span className="h-2 w-2 rounded-xs bg-amber-500" /> 60–84%
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <span className="h-2 w-2 rounded-xs bg-rose-500" /> &lt;60% blanked
                          </span>
                        </div>
                      )}
                      {ocrRawText && (
                        <pre className="mt-2 max-h-36 overflow-auto rounded-xl border border-slate-200/70 bg-slate-50 p-2.5 text-[11px] whitespace-pre-wrap text-slate-600">
                          {ocrRawText}
                        </pre>
                      )}
                      {ocrCompleted && rxFollowUp && (
                        <p className="mt-2 text-[11px] text-teal-800">
                          <strong>{tr('visitFollowUp')}:</strong> {rxFollowUp}
                        </p>
                      )}
                      {visionNotice && (
                        <p className="mt-2 rounded-xl border border-amber-200/80 bg-amber-50/70 px-3 py-2 text-[11px] text-amber-900">
                          {visionNotice}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={ocrBusy || visionBusy}
                        onClick={() => void runOcr()}
                        className="inline-flex flex-1 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-teal-700 px-3.5 py-2.5 text-xs font-semibold text-white transition hover:bg-teal-800 disabled:opacity-60"
                      >
                        {ocrBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
                        <span>{ocrCompleted ? (lang === 'ne' ? 'फेरि पढ्नुस्' : 'Re-scan') : tr('rxRunOcr')}</span>
                      </button>

                      <button
                        type="button"
                        disabled={ocrBusy || visionBusy}
                        onClick={() => void handleRunGeminiVision()}
                        className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200/80 bg-white px-3 py-2.5 text-xs font-semibold text-slate-800 transition hover:bg-slate-50 disabled:opacity-60"
                        title="Optional Gemini 2.5 Flash Vision OCR (requires session key)"
                      >
                        {visionBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5 text-teal-700" />}
                        <span>Vision AI</span>
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          openWhatsAppPrompt({
                            reason: 'low_confidence_ocr',
                            shortSummary:
                              lang === 'ne'
                                ? `पुर्जाको फोटो स्पष्ट छैन (OCR: ${ocrOverall}%) — पुष्टि गरिदिनुहोस्।`
                                : `Prescription image unclear (OCR confidence ${ocrOverall}%) — please confirm medicine names & doses.`,
                          })
                        }
                        className="inline-flex items-center justify-center rounded-xl bg-emerald-700 px-3 py-2.5 text-xs font-semibold text-white transition hover:bg-emerald-800"
                        title={tr('askDoctorWa')}
                        aria-label={tr('askDoctorWa')}
                      >
                        <MessageCircle className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>

          {draftMeds.length > 0 && (
            <div className="space-y-3 rounded-2xl border border-slate-200/75 bg-white p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold text-slate-800">
                  {lang === 'ne'
                    ? 'निकालिएका औषधिहरू (अस्पष्ट विवरण खाली राखियो)'
                    : 'Extracted draft lines (uncertain fields left blank)'}
                </p>
                <span className="text-[11px] text-slate-400">
                  {lang === 'ne' ? '<60% = खाली' : '<60% confidence = blank'}
                </span>
              </div>

              {draftMeds.map((d) => {
                const fuzzyHits = suggestionsById[d.id] ?? [];
                const isHighlighted = highlightedMedId === d.id;
                return (
                  <div
                    key={d.id}
                    ref={(el) => {
                      draftRowRefs.current[d.id] = el;
                    }}
                    className={`space-y-2.5 rounded-xl border p-4 transition ${
                      isHighlighted
                        ? 'border-teal-600 bg-teal-50/20 ring-2 ring-teal-600/20'
                        : 'border-slate-200/75'
                    }`}
                  >
                    <p className="text-[11px] text-slate-400">Raw OCR: “{d.rawLine}”</p>

                    {/* Clickable fuzzy suggestions — STRICTLY human-confirmed, never auto-filled */}
                    {fuzzyHits.length > 0 && (
                      <div className="space-y-1.5 rounded-xl border border-amber-200/75 bg-amber-50/50 p-2.5">
                        <p className="text-[10px] font-semibold text-amber-900">
                          {lang === 'ne'
                            ? 'के यो भन्न खोजिएको हो? (स्वतः भरिँदैन — ट्याप गरेर पुष्टि गर्नुस्)'
                            : 'Did you mean? (never auto-filled — tap only if matches photo)'}
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {fuzzyHits.map((hit) => (
                            <button
                              key={`${hit.entry.brand}-${hit.entry.genericName}`}
                              type="button"
                              onClick={() => applyFuzzySuggestion(d.id, hit)}
                              className="rounded-full border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-800 transition hover:border-teal-500 hover:bg-teal-50"
                            >
                              {hit.entry.brand} → <span className="text-slate-500">{hit.entry.genericName}</span>{' '}
                              <span className="tabular-nums text-amber-800">{hit.similarityPct}%</span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      {(['genericName', 'strength', 'brand', 'company', 'dose', 'durationDays'] as const).map((field) => (
                        <div key={field}>
                          <div className="mb-1 flex items-center justify-between gap-2">
                            <label className="text-[11px] font-medium capitalize text-slate-600">{field}</label>
                            <ConfidenceBadge
                              band={d[field].band}
                              confidence={d[field].confidence}
                              lang={lang}
                            />
                          </div>
                          <input
                            value={d[field].value ?? ''}
                            onChange={(e) => updateDraftField(d.id, field, e.target.value)}
                            placeholder={d[field].band === 'low' ? 'Unclear — left blank' : '—'}
                            className={`w-full rounded-xl border px-3 py-2 text-xs focus:outline-none ${
                              d[field].band === 'low'
                                ? 'border-rose-300 bg-rose-50/50 focus:border-rose-500'
                                : d[field].band === 'medium'
                                  ? 'border-amber-300 bg-amber-50/40 focus:border-amber-500'
                                  : 'border-slate-200/80 bg-slate-50/70 focus:border-teal-600 focus:bg-white'
                            }`}
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}

              <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-slate-200/80 p-3 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={rxHumanConfirmed}
                  onChange={(e) => setRxHumanConfirmed(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-teal-700"
                />
                <span>{tr('rxConfirmCheckbox')}</span>
              </label>

              <button
                type="button"
                disabled={!rxHumanConfirmed}
                onClick={handleSaveConfirmedRx}
                className="w-full rounded-xl bg-teal-700 py-3 text-sm font-semibold text-white transition hover:bg-teal-800 disabled:opacity-45"
              >
                {tr('rxSaveDraft')}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
