import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Loader2,
  Lock,
  MessageCircle,
  Mic,
  MicOff,
  Package,
  RefreshCw,
  Send,
  ShieldAlert,
  Sparkles,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { answerRagChatQuery, type RagChatCitation, type RagChatResult } from '../lib/ai';
import { preprocessPrescriptionImage } from '../lib/imagePreprocess';
import { scanPrescriptionImage } from '../lib/extractor';
import {
  detectDuplicateIngredients,
  evaluateAllergies,
  evaluatePackCheck,
  fuzzySuggestMedicines,
  getHighRiskEntry,
  lookupBrand,
} from '../lib/safety';
import { cleanupTranscript } from '../lib/audioFilter';
import {
  createSpeechRecognizer,
  isSpeechRecognitionSupported,
  speakText,
  stopSpeaking,
} from '../lib/voice';

type SampleStripKind = 'tegrital' | 'flexon';

interface CameraVerdict {
  tone: 'safe' | 'warning' | 'danger' | 'unknown';
  headline: string;
  subline: string;
  spokenText: string;
  ocrConfidence: number;
  rawText: string;
  detectedGeneric: string | null;
  detectedBrand: string | null;
  detectedCompany: string | null;
  detectedStrength: string | null;
  alerts: string[];
  fuzzyHints: string[];
  ragAnswer: string | null;
}

interface ChatTurn {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  result?: RagChatResult;
}

const SOURCE_BADGE: Record<RagChatCitation['sourceType'], { en: string; ne: string; cls: string }> = {
  my_record: { en: 'My Card', ne: 'मेरो कार्ड', cls: 'border-teal-200 bg-teal-50 text-teal-800' },
  nepal_catalog: { en: 'Catalog', ne: 'सूची', cls: 'border-slate-200 bg-slate-50 text-slate-700' },
  health_guide: { en: 'Guide', ne: 'गाइड', cls: 'border-amber-200 bg-amber-50 text-amber-900' },
};

async function buildSampleStripFile(kind: SampleStripKind): Promise<File | null> {
  const canvas = document.createElement('canvas');
  canvas.width = 880;
  canvas.height = 460;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = kind === 'tegrital' ? '#0f766e' : '#b45309';
  ctx.lineWidth = 6;
  ctx.strokeRect(24, 24, canvas.width - 48, canvas.height - 48);
  ctx.fillStyle = kind === 'tegrital' ? '#0f766e' : '#b45309';
  ctx.fillRect(24, 24, canvas.width - 48, 66);

  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 26px system-ui, -apple-system, sans-serif';
  ctx.fillText(
    kind === 'tegrital' ? 'DEMO MEDICINE STRIP BOX' : 'DEMO OTC PAIN RELIEF STRIP',
    56,
    66,
  );

  ctx.fillStyle = '#0f172a';
  if (kind === 'tegrital') {
    ctx.font = 'bold 48px system-ui, -apple-system, sans-serif';
    ctx.fillText('Tab Tegrital CR 200 mg', 56, 175);
    ctx.fillStyle = '#334155';
    ctx.font = '600 28px system-ui, -apple-system, sans-serif';
    ctx.fillText('Carbamazepine SR Tablets', 56, 236);
    ctx.font = '600 26px system-ui, -apple-system, sans-serif';
    ctx.fillText('Mfg by Novartis', 56, 298);
    ctx.fillStyle = '#64748b';
    ctx.font = '20px system-ui, -apple-system, sans-serif';
    ctx.fillText('Sustained Release · 10 Tablets · Sample Label', 56, 368);
  } else {
    ctx.font = 'bold 48px system-ui, -apple-system, sans-serif';
    ctx.fillText('Tab Flexon 500 mg', 56, 175);
    ctx.fillStyle = '#334155';
    ctx.font = '600 28px system-ui, -apple-system, sans-serif';
    ctx.fillText('Ibuprofen + Paracetamol Tablets', 56, 236);
    ctx.font = '600 26px system-ui, -apple-system, sans-serif';
    ctx.fillText('Mfg by Aristo', 56, 298);
    ctx.fillStyle = '#64748b';
    ctx.font = '20px system-ui, -apple-system, sans-serif';
    ctx.fillText('Contains Paracetamol + Ibuprofen · Sample Label', 56, 368);
  }

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) return null;
  return new File([blob], `sample-strip-${kind}.png`, { type: 'image/png' });
}

/**
 * Gemini Live-style continuous "Show & Ask" camera + inline multi-turn RAG chat.
 * Reads PRINTED strip & box labels only — never identifies loose unmarked pills.
 * Rendered outside .view-enter in AppShell so fixed positioning stays viewport-centered.
 */
export function LiveCameraAskModal() {
  const { store, lang, tr, cameraAskOpen, setCameraAskOpen, openWhatsAppPrompt, toast } = useApp();

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [liveScanEnabled, setLiveScanEnabled] = useState(true);
  const [isAutoScanning, setIsAutoScanning] = useState(false);
  const [locked, setLocked] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [verdict, setVerdict] = useState<CameraVerdict | null>(null);

  // Inline multi-turn chat state
  const [chatTurns, setChatTurns] = useState<ChatTurn[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [chatBusy, setChatBusy] = useState(false);
  const [openCitationKey, setOpenCitationKey] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const [speakingId, setSpeakingId] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recRef = useRef<ReturnType<typeof createSpeechRecognizer>>(null);
  const scanningRef = useRef(false);
  const scanIntervalRef = useRef<number | null>(null);
  const speakTimerRef = useRef<number | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const supported = isSpeechRecognitionSupported();

  function clearSpeakTimer() {
    if (speakTimerRef.current !== null) {
      window.clearTimeout(speakTimerRef.current);
      speakTimerRef.current = null;
    }
  }

  function clearScanInterval() {
    if (scanIntervalRef.current !== null) {
      window.clearInterval(scanIntervalRef.current);
      scanIntervalRef.current = null;
    }
  }

  function stopCamera() {
    clearScanInterval();
    scanningRef.current = false;
    setIsAutoScanning(false);
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setCameraActive(false);
  }

  function stopMic() {
    try {
      recRef.current?.stop();
    } catch {
      // ignore
    }
    recRef.current = null;
    setListening(false);
  }

  function speakOnce(text: string, id: string) {
    clearSpeakTimer();
    stopSpeaking();
    setSpeakingId(id);
    speakText(text, lang);
    const estMs = Math.min(20000, Math.max(3000, text.length * 65));
    speakTimerRef.current = window.setTimeout(() => {
      speakTimerRef.current = null;
      setSpeakingId((curr) => (curr === id ? null : curr));
    }, estMs);
  }

  function toggleSpeak(text: string, id: string) {
    if (speakingId === id) {
      clearSpeakTimer();
      stopSpeaking();
      setSpeakingId(null);
      return;
    }
    speakOnce(text, id);
  }

  async function startCamera() {
    setCameraError(null);
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setCameraError(
        lang === 'ne'
          ? 'यो उपकरणमा लाइभ क्यामेरा छैन — फोटो अपलोड वा नमुना बट्टा प्रयोग गर्नुस्।'
          : 'Live camera unavailable here — upload a photo or tap a sample strip below.',
      );
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      });
      streamRef.current = stream;
      setLocked(false);
      setPreviewUrl(null);
      setLiveScanEnabled(true);
      setCameraActive(true);
    } catch {
      setCameraError(
        lang === 'ne'
          ? 'क्यामेरा अनुमति पाइएन — फोटो अपलोड वा नमुना बट्टा थिच्नुहोस्।'
          : 'Camera permission unavailable — upload a label photo or try a sample strip.',
      );
    }
  }

  // Attach MediaStream AFTER <video> mounts
  useEffect(() => {
    if (!cameraActive || !streamRef.current || !videoRef.current) return;
    const video = videoRef.current;
    video.srcObject = streamRef.current;
    video.play().catch(() => {});
  }, [cameraActive]);

  useEffect(() => {
    if (!cameraAskOpen) {
      stopCamera();
      stopMic();
      clearSpeakTimer();
      stopSpeaking();
      setSpeakingId(null);
      setLocked(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cameraAskOpen]);

  useEffect(() => {
    if (!cameraAskOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        stopCamera();
        stopMic();
        clearSpeakTimer();
        stopSpeaking();
        setCameraAskOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cameraAskOpen, setCameraAskOpen]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [chatTurns, chatBusy]);

  useEffect(() => {
    return () => {
      stopCamera();
      stopMic();
      clearSpeakTimer();
      stopSpeaking();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function evaluateFile(file: File, options: { silent?: boolean; autoLockOnlyIfMatched?: boolean } = {}) {
    if (scanningRef.current) return;
    scanningRef.current = true;
    if (options.silent) {
      setIsAutoScanning(true);
    } else {
      setBusy(true);
      setProgress(0);
      clearSpeakTimer();
      stopSpeaking();
      setSpeakingId(null);
    }

    try {
      const cv = await preprocessPrescriptionImage(file, { sharpen: true, binarize: false });
      if (!options.silent) setPreviewUrl(cv.processedDataUrl);
      const ocr = await scanPrescriptionImage(
        cv.processedBlob,
        options.silent ? undefined : setProgress,
        { width: cv.width, height: cv.height },
      );

      const raw = ocr.rawText.trim();
      const lower = raw.toLowerCase();
      const firstMed = ocr.medicines[0];

      let detectedBrand: string | null = firstMed?.brand.value ?? null;
      let detectedGeneric: string | null = firstMed?.genericName.value ?? null;
      const detectedStrength: string | null = firstMed?.strength.value ?? null;
      const detectedCompany: string | null = firstMed?.company.value ?? null;

      if (!detectedGeneric) {
        const words = lower.split(/[^a-z0-9]+/).filter((w) => w.length >= 4);
        for (const w of words) {
          const hit = lookupBrand(w);
          if (hit) {
            detectedBrand = detectedBrand ?? w;
            detectedGeneric = hit.genericName;
            break;
          }
        }
      }

      // During silent background live polling, skip noisy/empty frames cleanly
      if (options.autoLockOnlyIfMatched && (!detectedGeneric || ocr.overallConfidence < 55)) {
        return;
      }

      const fuzzyHints: string[] = [];
      if (!detectedGeneric && raw) {
        const words = lower.split(/[^a-z0-9]+/).filter((w) => w.length >= 4);
        for (const w of words.slice(0, 6)) {
          for (const h of fuzzySuggestMedicines(w, 2)) {
            const label = `${h.entry.brand} (${h.entry.genericName}, ${h.similarityPct}%)`;
            if (!fuzzyHints.includes(label)) fuzzyHints.push(label);
          }
        }
      }

      const activeMeds = store.medicines.filter((m) => m.status === 'active');
      const mappedBrand = detectedBrand ? lookupBrand(detectedBrand) : null;
      const effectiveGeneric = (detectedGeneric ?? mappedBrand?.genericName ?? '').toLowerCase();
      const effectiveIngredients =
        mappedBrand?.ingredients ??
        (effectiveGeneric
          ? effectiveGeneric
              .split(/[+,/]/)
              .map((s) => s.trim())
              .filter(Boolean)
          : []);

      const allergyEval = evaluateAllergies(
        effectiveGeneric || null,
        effectiveIngredients,
        store.allergies,
        detectedBrand,
      );

      const hypotheticalMeds = effectiveGeneric
        ? [
            ...activeMeds,
            {
              id: '__camera_scanned__',
              genericName: effectiveGeneric,
              brand: detectedBrand,
              ingredients: effectiveIngredients,
              status: 'active' as const,
            },
          ]
        : activeMeds;
      const dupes = detectDuplicateIngredients(hypotheticalMeds).filter((d) =>
        d.medicineIds.includes('__camera_scanned__'),
      );

      const matchingCardMed = effectiveGeneric
        ? activeMeds.find((m) => m.genericName.toLowerCase() === effectiveGeneric)
        : undefined;
      const packEval = matchingCardMed
        ? evaluatePackCheck(
            matchingCardMed,
            {
              confirmed: ocr.overallConfidence >= 60,
              readable: ocr.overallConfidence >= 60,
              genericName: detectedGeneric,
              strength: detectedStrength,
              releaseType: /sr|cr|sustained/i.test(raw)
                ? 'sustained'
                : /er|xr|extended/i.test(raw)
                  ? 'extended'
                  : 'immediate',
              form: 'tablet',
              brand: detectedBrand,
              company: detectedCompany,
            },
            store.allergies,
            activeMeds,
          )
        : null;

      const hr = effectiveGeneric ? getHighRiskEntry(effectiveGeneric) : null;
      const alerts: string[] = [];
      let tone: CameraVerdict['tone'] = 'unknown';
      let headline =
        lang === 'ne' ? 'लेबल स्पष्ट पढिएन — अनुमान गरिएन' : 'Label unclear — nothing guessed';
      let subline =
        lang === 'ne'
          ? 'पत्ता अलि नजिक वा उज्यालोमा देखाउनुहोस् वा डाक्टरलाई WhatsApp मा सोध्नुहोस्।'
          : 'Hold the strip closer in bright light, or ask your doctor on WhatsApp.';

      if (allergyEval.result === 'conflict') {
        tone = 'danger';
        headline =
          lang === 'ne'
            ? `रोक्नुस्! एलर्जी मेल खायो (${allergyEval.matchedAllergies.join(', ')})`
            : `Stop — Allergy conflict (${allergyEval.matchedAllergies.join(', ')})`;
        subline =
          lang === 'ne'
            ? 'खानुअघि तुरुन्त डाक्टरलाई सोध्नुहोस्।'
            : 'Do not take before confirming with your doctor.';
        alerts.push(
          lang === 'ne'
            ? `रेकर्ड एलर्जीसँग मिल्यो: ${allergyEval.matchedAllergies.join(', ')}`
            : `Matches recorded allergy: ${allergyEval.matchedAllergies.join(', ')}`,
        );
      } else if (packEval && (packEval.result === 'do_not_take' || packEval.result === 'different_medicine')) {
        tone = 'danger';
        headline =
          lang === 'ne' ? 'नखानुस् — कार्डसँग मिलेन' : 'Do not take — mismatch with your card';
        subline =
          lang === 'ne'
            ? 'शक्ति वा रिलिज प्रकार फरक भेटियो।'
            : 'Strength, generic, or release type differs from your active card.';
        alerts.push(`5-step check: ${packEval.result}`);
      } else if (dupes.length > 0) {
        tone = 'warning';
        const sharedNames = dupes.map((d) => d.ingredient).join(', ');
        headline =
          lang === 'ne'
            ? `सावधान! समान तत्व दोहोरियो: ${sharedNames}`
            : `Caution — Shared ingredient: ${sharedNames}`;
        subline =
          lang === 'ne'
            ? 'सक्रिय औषधिसँग एउटै तत्व छ। सँगै खानुअघि डाक्टरलाई सोध्नुहोस्।'
            : 'Already inside another active medicine on your card. Ask doctor/pharmacist before taking together.';
        for (const d of dupes) {
          alerts.push(
            `${d.ingredient}: ${d.medicineNames.filter((n) => !n.includes('__')).join(' + ')}`,
          );
        }
      } else if (packEval && packEval.result === 'check_company') {
        tone = 'warning';
        headline =
          lang === 'ne' ? 'उही औषधि — कम्पनी फरक छ!' : 'Same medicine — different company!';
        subline =
          lang === 'ne'
            ? 'प्रयोग गर्नुअघि आजै डाक्टर वा फार्मासिस्टलाई सोध्नुहोस्।'
            : 'Ask your doctor or pharmacist before switching companies.';
        alerts.push(`${matchingCardMed?.company ?? '—'} → ${detectedCompany ?? 'unknown'}`);
      } else if (packEval && packEval.result === 'match') {
        tone = 'safe';
        headline = lang === 'ne' ? 'तपाईंको कार्डसँग मिल्यो' : 'Matches your medicine card';
        subline = `${effectiveGeneric}${detectedStrength ? ` · ${detectedStrength}` : ''}${detectedCompany ? ` · ${detectedCompany}` : ''}`;
      } else if (effectiveGeneric) {
        tone = hr ? 'warning' : 'safe';
        headline =
          lang === 'ne'
            ? `पढियो: ${detectedBrand ?? effectiveGeneric}`
            : `Locked: ${detectedBrand ?? effectiveGeneric}`;
        subline = `${effectiveGeneric}${detectedStrength ? ` · ${detectedStrength}` : ''}${detectedCompany ? ` · ${detectedCompany}` : ''}`;
      }

      if (hr) {
        alerts.push(
          lang === 'ne' ? `उच्च जोखिम: ${hr.riskNoteNe}` : `High-risk med: ${hr.riskNoteEn}`,
        );
      }

      const ragRes = effectiveGeneric
        ? await answerRagChatQuery({
            query: effectiveGeneric,
            store: {
              medicines: store.medicines,
              allergies: store.allergies,
              visits: store.visits,
              packChecks: store.packChecks,
            },
            lang,
            imageContext: effectiveGeneric,
          })
        : null;

      const spokenText = `${headline}. ${subline}`;
      const nextVerdict: CameraVerdict = {
        tone,
        headline,
        subline,
        spokenText,
        ocrConfidence: ocr.overallConfidence,
        rawText: raw,
        detectedGeneric: effectiveGeneric || null,
        detectedBrand,
        detectedCompany,
        detectedStrength,
        alerts,
        fuzzyHints,
        ragAnswer: ragRes && !ragRes.abstained ? ragRes.answer : null,
      };

      setVerdict(nextVerdict);
      if (effectiveGeneric) {
        setLocked(true);
        // Replace (never duplicate) the auto-verdict intro turn for the currently locked strip
        const conciseText =
          ragRes && !ragRes.abstained
            ? ragRes.answer
            : `${headline}. ${subline}`;
        setChatTurns((prev) => {
          const withoutAuto = prev.filter((t) => !t.id.startsWith('v-'));
          const alreadySame = withoutAuto.some(
            (t) => t.role === 'assistant' && t.text === conciseText,
          );
          if (alreadySame) return withoutAuto;
          return [
            ...withoutAuto,
            {
              id: `v-${effectiveGeneric}`,
              role: 'assistant',
              text: conciseText,
              ...(ragRes ? { result: ragRes } : {}),
            },
          ];
        });
      }
    } catch {
      if (!options.silent) {
        toast(lang === 'ne' ? 'लेबल पढ्न सकिएन' : 'Could not analyze strip image', 'danger');
      }
    } finally {
      scanningRef.current = false;
      setIsAutoScanning(false);
      if (!options.silent) setBusy(false);
    }
  }

  // Keep latest evaluateFile in a ref for the live auto-scan interval
  const evaluateRef = useRef(evaluateFile);
  evaluateRef.current = evaluateFile;

  // Live Auto-Scan polling (~2.5s) while camera is open, liveScanEnabled, and not locked
  useEffect(() => {
    clearScanInterval();
    if (!cameraAskOpen || !cameraActive || !liveScanEnabled || locked) return;

    scanIntervalRef.current = window.setInterval(() => {
      const video = videoRef.current;
      if (!video || video.readyState < 2 || video.videoWidth === 0 || scanningRef.current) return;
      const canvas = document.createElement('canvas');
      canvas.width = Math.min(960, video.videoWidth);
      canvas.height = Math.round((video.videoHeight / video.videoWidth) * canvas.width);
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      canvas.toBlob((blob) => {
        if (!blob || scanningRef.current) return;
        const frameFile = new File([blob], 'live-frame.png', { type: 'image/png' });
        void evaluateRef.current(frameFile, { silent: true, autoLockOnlyIfMatched: true });
      }, 'image/png');
    }, 2500);

    return () => clearScanInterval();
  }, [cameraAskOpen, cameraActive, liveScanEnabled, locked]);

  async function handleSnapFromCamera() {
    const video = videoRef.current;
    if (!video || !cameraActive) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth || 960;
    canvas.height = video.videoHeight || 540;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) return;
    await evaluateFile(new File([blob], 'camera-strip.png', { type: 'image/png' }));
  }

  async function handleSampleStrip(kind: SampleStripKind) {
    stopCamera();
    setLocked(false);
    setChatTurns([]);
    const file = await buildSampleStripFile(kind);
    if (!file) return;
    await evaluateFile(file);
  }

  function handleScanAnother() {
    setLocked(false);
    setVerdict(null);
    setPreviewUrl(null);
    setChatTurns([]);
    clearSpeakTimer();
    stopSpeaking();
    setSpeakingId(null);
    if (!cameraActive && streamRef.current === null) {
      void startCamera();
    }
  }

  async function sendChat(rawQuery: string, options: { fromMic?: boolean } = {}) {
    const clean = cleanupTranscript(rawQuery);
    if (!clean || chatBusy) return;
    setChatInput('');
    const userTurn: ChatTurn = { id: `u-${Date.now()}`, role: 'user', text: clean };
    setChatTurns((prev) => [...prev, userTurn]);
    setChatBusy(true);
    try {
      const imageContext = verdict?.detectedBrand || verdict?.detectedGeneric || verdict?.rawText || undefined;
      const res = await answerRagChatQuery({
        query: clean,
        store: {
          medicines: store.medicines,
          allergies: store.allergies,
          visits: store.visits,
          packChecks: store.packChecks,
        },
        lang,
        ...(imageContext ? { imageContext } : {}),
      });
      const turnId = `a-${Date.now()}`;
      setChatTurns((prev) => [...prev, { id: turnId, role: 'assistant', text: res.answer, result: res }]);
      if (options.fromMic) speakOnce(res.answer, turnId);
    } finally {
      setChatBusy(false);
    }
  }

  function toggleVoiceAsk() {
    if (listening) {
      stopMic();
      return;
    }
    if (!supported) {
      toast(tr('voiceUnsupported'), 'warning');
      return;
    }
    const rec = createSpeechRecognizer({
      language: lang,
      continuous: false,
      onTranscript: (text, isFinal) => {
        const clean = cleanupTranscript(text);
        setChatInput(clean);
        if (isFinal) {
          stopMic();
          if (clean) void sendChat(clean, { fromMic: true });
        }
      },
      onError: () => stopMic(),
      onEnd: () => setListening(false),
    });
    if (!rec) return;
    recRef.current = rec;
    try {
      setListening(true);
      rec.start();
    } catch {
      setListening(false);
    }
  }

  if (!cameraAskOpen) return null;

  const quickChips =
    lang === 'ne'
      ? [
          'यो मेरो औषधिसँग सुरक्षित छ?',
          'यो औषधि के को लागि हो?',
          'खुराक छुटेमा के गर्ने?',
        ]
      : ['Is this safe with my meds?', 'What is this for?', 'What if I miss a dose?'];

  const statusPill = locked && verdict
    ? {
        cls:
          verdict.tone === 'danger'
            ? 'bg-rose-600/95 text-white'
            : verdict.tone === 'warning'
              ? 'bg-amber-500/95 text-slate-950'
              : 'bg-emerald-600/95 text-white',
        text: `${verdict.detectedBrand ?? verdict.detectedGeneric ?? 'Strip'}${verdict.detectedStrength ? ` ${verdict.detectedStrength}` : ''}`,
      }
    : isAutoScanning
      ? { cls: 'bg-slate-900/85 text-teal-200', text: lang === 'ne' ? 'पत्ता पढ्दै…' : 'Scanning strip…' }
      : {
          cls: 'bg-slate-900/80 text-white',
          text: lang === 'ne' ? 'छापिएको पत्ता स्थिर राख्नुस्…' : 'Hold printed strip steady…',
        };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60 p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={lang === 'ne' ? 'लाइभ क्यामेरा र च्याट' : 'Live Show & Ask Camera'}
    >
      <div className="modal-enter flex max-h-[94dvh] w-full max-w-4xl flex-col overflow-hidden rounded-t-3xl border border-slate-200/80 bg-white shadow-2xl sm:rounded-3xl">
        {/* Header */}
        <div className="flex items-start justify-between border-b border-slate-100 px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-teal-700 text-white">
              <Camera className="h-4.5 w-4.5" />
            </div>
            <div className="min-w-0">
              <h2 className="truncate text-sm font-bold tracking-tight text-slate-900 sm:text-base">
                {lang === 'ne' ? 'लाइभ क्यामेरा · देखाएर कुरा गर्नुस्' : 'Show & Ask · Live Camera Chat'}
              </h2>
              <p className="truncate text-[11px] text-slate-500">
                {lang === 'ne'
                  ? 'छापिएको लेबल मात्र पढ्छ — खुला चक्की पहिचान गर्दैन।'
                  : 'Reads printed strip & box labels only — never identifies loose unmarked pills.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              stopCamera();
              stopMic();
              clearSpeakTimer();
              stopSpeaking();
              setCameraAskOpen(false);
            }}
            className="rounded-full p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            aria-label={tr('close')}
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        {/* Split Live Studio: Camera left, Inline Multi-Turn RAG Chat right */}
        <div className="grid flex-1 grid-cols-1 overflow-y-auto md:grid-cols-12 md:overflow-hidden">
          {/* LEFT: Live Camera Viewfinder + Controls */}
          <div className="flex flex-col gap-3 border-b border-slate-100 p-4 md:col-span-5 md:overflow-y-auto md:border-r md:border-b-0">
            <div className="relative aspect-[16/10] w-full overflow-hidden rounded-2xl border border-slate-200/80 bg-[#0b1215]">
              {cameraActive ? (
                <>
                  <video ref={videoRef} playsInline muted className="h-full w-full object-cover" />
                  {/* Subtle viewfinder corner brackets */}
                  <div className="pointer-events-none absolute inset-4" aria-hidden="true">
                    <span className="absolute left-0 top-0 h-5 w-5 rounded-tl-md border-l-2 border-t-2 border-teal-300/85" />
                    <span className="absolute right-0 top-0 h-5 w-5 rounded-tr-md border-r-2 border-t-2 border-teal-300/85" />
                    <span className="absolute bottom-0 left-0 h-5 w-5 rounded-bl-md border-b-2 border-l-2 border-teal-300/85" />
                    <span className="absolute bottom-0 right-0 h-5 w-5 rounded-br-md border-b-2 border-r-2 border-teal-300/85" />
                  </div>
                  {/* Live Status Pill */}
                  <div className="pointer-events-none absolute inset-x-3 bottom-2.5 flex justify-center">
                    <span
                      className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-semibold shadow-sm ${statusPill.cls}`}
                    >
                      {locked ? (
                        <Lock className="h-3 w-3" />
                      ) : isAutoScanning ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#14b8a6]" />
                      )}
                      <span className="truncate">{statusPill.text}</span>
                    </span>
                  </div>
                </>
              ) : previewUrl ? (
                <img
                  src={previewUrl}
                  alt="Scanned medicine strip"
                  className="h-full w-full bg-slate-50 object-contain"
                />
              ) : (
                <div className="flex h-full flex-col items-center justify-center gap-2 px-4 text-center text-slate-300">
                  <Package className="h-7 w-7 text-[#14b8a6]" />
                  <p className="text-[11px] leading-relaxed">
                    {cameraError ??
                      (lang === 'ne'
                        ? 'क्यामेरा खोल्नुहोस् — पत्ता देख्नेबित्तिकै स्वतः लक हुन्छ।'
                        : 'Open camera — strips auto-lock so you can chat live without re-snapping.')}
                  </p>
                </div>
              )}
            </div>

            {/* Primary Controls */}
            <div className="flex flex-wrap items-center gap-2">
              {cameraActive ? (
                <>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleSnapFromCamera()}
                    className="inline-flex flex-1 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-teal-700 px-3 py-2 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-55"
                  >
                    <Camera className="h-3.5 w-3.5" />
                    <span>{lang === 'ne' ? 'खिचेर जाँच्नुस्' : 'Snap & Explain'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setLiveScanEnabled((v) => !v)}
                    className={`rounded-xl border px-3 py-2 text-[11px] font-semibold transition ${
                      liveScanEnabled
                        ? 'border-teal-300 bg-teal-50 text-teal-800'
                        : 'border-slate-200 bg-white text-slate-500'
                    }`}
                  >
                    {liveScanEnabled ? 'Live ON' : 'Live OFF'}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void startCamera()}
                  className="inline-flex flex-1 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-teal-700 px-3 py-2.5 text-xs font-semibold text-white hover:bg-teal-800"
                >
                  <Camera className="h-3.5 w-3.5" />
                  <span>{lang === 'ne' ? 'लाइभ क्यामेरा' : 'Open Camera'}</span>
                </button>
              )}

              <label className="inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50">
                <Upload className="h-3.5 w-3.5" />
                <span>{lang === 'ne' ? 'फोटो' : 'Upload'}</span>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  capture="environment"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) {
                      stopCamera();
                      void evaluateFile(f);
                    }
                  }}
                />
              </label>
            </div>

            {locked && verdict && (
              <div
                className={`space-y-2 rounded-2xl border p-3 text-xs ${
                  verdict.tone === 'danger'
                    ? 'border-rose-300 bg-rose-50 text-rose-950'
                    : verdict.tone === 'warning'
                      ? 'border-amber-300 bg-amber-50 text-amber-950'
                      : 'border-emerald-300 bg-emerald-50 text-emerald-950'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2">
                    {verdict.tone === 'danger' ? (
                      <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-700" />
                    ) : verdict.tone === 'warning' ? (
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                    ) : (
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
                    )}
                    <div>
                      <p className="font-bold leading-snug">{verdict.headline}</p>
                      <p className="text-[11px] opacity-85">{verdict.subline}</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleScanAnother}
                    className="inline-flex shrink-0 items-center gap-1 rounded-full border border-black/15 bg-white/85 px-2.5 py-1 text-[10px] font-semibold text-slate-800 hover:bg-white"
                  >
                    <RefreshCw className="h-3 w-3" />
                    <span>{lang === 'ne' ? 'अर्को' : 'Scan another'}</span>
                  </button>
                </div>
                {verdict.alerts.length > 0 && (
                  <p className="text-[11px] font-medium">{verdict.alerts.join(' · ')}</p>
                )}
                {verdict.fuzzyHints.length > 0 && (
                  <p className="text-[10px] opacity-75">
                    Hints (manual check): {verdict.fuzzyHints.join(' · ')}
                  </p>
                )}
              </div>
            )}

            {busy && (
              <div className="flex items-center justify-between rounded-xl border border-teal-200/70 bg-teal-50/40 px-3 py-2 text-[11px] font-medium text-teal-900">
                <span className="inline-flex items-center gap-1.5">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-teal-700" />
                  {lang === 'ne' ? 'पढ्दै…' : 'Reading label…'}
                </span>
                <span className="tabular-nums">{progress}%</span>
              </div>
            )}

            {/* 2 Sample Strip Demos for desktop testing */}
            <div className="space-y-1.5 pt-1">
              <p className="text-[10px] font-medium text-slate-500">
                {lang === 'ne' ? 'नमुना बट्टा (क्यामेरा बिना):' : 'Sample strips (no webcam needed):'}
              </p>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleSampleStrip('tegrital')}
                  className="rounded-xl border border-teal-200/80 bg-teal-50/40 px-2.5 py-2 text-left text-[11px] font-semibold text-teal-950 hover:bg-teal-50 disabled:opacity-50"
                >
                  Tegrital CR
                  <span className="block text-[10px] font-normal text-teal-800/75">Novartis · SR</span>
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleSampleStrip('flexon')}
                  className="rounded-xl border border-amber-200/80 bg-amber-50/40 px-2.5 py-2 text-left text-[11px] font-semibold text-amber-950 hover:bg-amber-50 disabled:opacity-50"
                >
                  Flexon
                  <span className="block text-[10px] font-normal text-amber-900/75">Duplicate check</span>
                </button>
              </div>
            </div>
          </div>

          {/* RIGHT: Inline Multi-Turn Live RAG Chat */}
          <div className="flex min-h-[280px] flex-col md:col-span-7 md:overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50/60 px-4 py-2 text-[11px]">
              <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700">
                <Sparkles className="h-3.5 w-3.5 text-teal-700" />
                {verdict?.detectedBrand || verdict?.detectedGeneric
                  ? `${lang === 'ne' ? 'कुराकानी:' : 'Chatting about'} ${verdict.detectedBrand ?? verdict.detectedGeneric}`
                  : lang === 'ne'
                    ? 'लाइभ औषधि सहायक'
                    : 'Live Strip Chat'}
              </span>
              <span className="text-[10px] text-slate-400">
                {lang === 'ne' ? 'कार्ड + नेपाल गाइड' : 'Card + Nepal guide'}
              </span>
            </div>

            <div className="flex-1 space-y-2.5 overflow-y-auto px-4 py-3">
              {chatTurns.length === 0 ? (
                <p className="py-4 text-center text-xs leading-relaxed text-slate-400">
                  {lang === 'ne'
                    ? 'पत्ता देखाउनुहोस् वा तलको प्रश्न थिचेर/माइक बोलेर तुरुन्त सोध्नुहोस्।'
                    : 'Point at a strip (or tap a sample), then tap a question or speak into the mic.'}
                </p>
              ) : (
                chatTurns.map((turn) => (
                  <div
                    key={turn.id}
                    className={`flex flex-col ${turn.role === 'user' ? 'items-end' : 'items-start'}`}
                  >
                    <div
                      className={`max-w-[92%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed ${
                        turn.role === 'user'
                          ? 'bg-teal-700 text-white'
                          : turn.result?.abstained
                            ? 'border border-amber-200 bg-amber-50/70 text-amber-950'
                            : 'border border-slate-200/80 bg-slate-50/80 text-slate-800'
                      }`}
                    >
                      <p>{turn.text}</p>

                      {turn.role === 'assistant' && (
                        <div className="mt-2 space-y-1.5 border-t border-slate-200/60 pt-1.5">
                          {turn.result && turn.result.citations.length > 0 && (
                            <div className="space-y-1">
                              <div className="flex flex-wrap gap-1">
                                {turn.result.citations.slice(0, 3).map((cit) => {
                                  const key = `${turn.id}-${cit.id}`;
                                  const isOpen = openCitationKey === key;
                                  const meta = SOURCE_BADGE[cit.sourceType];
                                  return (
                                    <button
                                      key={key}
                                      type="button"
                                      onClick={() => setOpenCitationKey(isOpen ? null : key)}
                                      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${meta.cls}`}
                                    >
                                      <span>{lang === 'ne' ? meta.ne : meta.en}</span>
                                      {isOpen ? (
                                        <ChevronUp className="h-2.5 w-2.5" />
                                      ) : (
                                        <ChevronDown className="h-2.5 w-2.5" />
                                      )}
                                    </button>
                                  );
                                })}
                              </div>
                              {turn.result.citations.slice(0, 3).map((cit) => {
                                const key = `${turn.id}-${cit.id}`;
                                if (openCitationKey !== key) return null;
                                return (
                                  <p
                                    key={`${key}-snip`}
                                    className="rounded-lg border border-slate-200 bg-white p-2 text-[10px] text-slate-600"
                                  >
                                    <strong className="text-slate-900">{cit.title}:</strong> {cit.snippet}
                                  </p>
                                );
                              })}
                            </div>
                          )}

                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => toggleSpeak(turn.text, turn.id)}
                              className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-[10px] font-semibold text-slate-700 hover:bg-slate-100"
                            >
                              {speakingId === turn.id ? (
                                <>
                                  <VolumeX className="h-3 w-3 text-rose-600" />
                                  <span>{tr('stop')}</span>
                                </>
                              ) : (
                                <>
                                  <Volume2 className="h-3 w-3 text-teal-700" />
                                  <span>{tr('listen')}</span>
                                </>
                              )}
                            </button>
                            {(turn.result?.shouldSuggestDoctor || turn.result?.abstained) && (
                              <button
                                type="button"
                                onClick={() =>
                                  openWhatsAppPrompt({
                                    reason: 'manual_question',
                                    shortSummary: turn.text.slice(0, 160),
                                  })
                                }
                                className="inline-flex items-center gap-1 rounded-full bg-emerald-700 px-2.5 py-0.5 text-[10px] font-semibold text-white hover:bg-emerald-800"
                              >
                                <MessageCircle className="h-3 w-3" />
                                <span>{lang === 'ne' ? 'डाक्टरलाई सोध्नुस्' : 'Ask doctor'}</span>
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                ))
              )}

              {chatBusy && (
                <div className="inline-flex items-center gap-1.5 rounded-2xl border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-500">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-teal-700" />
                  <span>{lang === 'ne' ? 'उत्तर खोज्दै…' : 'Checking card & guide…'}</span>
                </div>
              )}
              <div ref={chatEndRef} />
            </div>

            {/* 3 Quick Question Chips + Input Bar */}
            <div className="space-y-2 border-t border-slate-100 bg-white px-4 py-3">
              <div className="flex flex-wrap gap-1.5">
                {quickChips.map((chip) => (
                  <button
                    key={chip}
                    type="button"
                    disabled={chatBusy}
                    onClick={() => void sendChat(chip)}
                    className="rounded-full border border-slate-200/80 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-700 transition hover:border-teal-300 hover:bg-teal-50/40 disabled:opacity-50"
                  >
                    {chip}
                  </button>
                ))}
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void sendChat(chatInput);
                }}
                className="flex items-center gap-2"
              >
                <button
                  type="button"
                  onClick={toggleVoiceAsk}
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${
                    listening
                      ? 'mic-pulse-rec bg-rose-600 text-white'
                      : 'border border-slate-200 bg-slate-50 text-teal-700 hover:bg-teal-50'
                  }`}
                  aria-label={listening ? tr('stop') : tr('navVoice')}
                >
                  {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                </button>
                <input
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  placeholder={
                    lang === 'ne' ? 'नेपाली वा अंग्रेजीमा सोध्नुस्...' : 'Ask about this strip...'
                  }
                  className="flex-1 rounded-full border border-slate-200/80 bg-slate-50/70 px-3.5 py-2 text-xs focus:border-teal-600 focus:bg-white focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={!chatInput.trim() || chatBusy}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-teal-700 text-white hover:bg-teal-800 disabled:opacity-40"
                  aria-label="Send"
                >
                  <Send className="h-3.5 w-3.5" />
                </button>
              </form>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
