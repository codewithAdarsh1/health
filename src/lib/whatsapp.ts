import type { Language, WhatsAppAlert } from './schemas';
import { getSupabaseClient, isWhatsAppEdgeFnEnabled } from './supabase';
import { makeId } from './store';

export interface WhatsAppAlertRequest {
  doctorName: string;
  doctorPhone: string;
  reason: WhatsAppAlert['reason'];
  shortSummary: string;
  language: Language;
  referenceCode?: string;
}

export function formatDoctorDisplayName(name: string, language: Language = 'en'): string {
  const clean = name.trim();
  if (!clean) return '';
  if (/^(?:dr\.?|डा\.?)\s+/i.test(clean)) return clean;
  return language === 'ne' ? `डा. ${clean}` : `Dr. ${clean}`;
}

export function cleanWhatsAppPhone(phone: string): string {
  const digits = phone.replace(/[^\d]/g, '');
  if (digits.length === 10 && digits.startsWith('9')) {
    return `977${digits}`; // Default Nepal country code for 10-digit mobile numbers
  }
  return digits;
}

export function generateReferenceCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = 'SS-';
  for (let i = 0; i < 4; i++) {
    out += chars[Math.floor(Math.random() * chars.length)] ?? 'X';
  }
  return out;
}

/**
 * Privacy-first short WhatsApp alert text (no unnecessary sensitive dump;
 * patient always previews and consents before opening/sending).
 */
export function buildShortWhatsAppMessage(req: WhatsAppAlertRequest): string {
  const ref = req.referenceCode ?? generateReferenceCode();
  const reasonLine =
    req.language === 'ne'
      ? {
          verify_doctor: `डाक्टर प्रमाणिकरण कोड: ${ref}`,
          low_confidence_ocr: `पुर्जाको विवरण अस्पष्ट छ (${ref})`,
          pack_warning: `फार्मेसी प्याक जाँच चेतावनी (${ref})`,
          allergy_conflict: `एलर्जी सम्बन्धी जाँच आवश्यक (${ref})`,
          visit_clarification: `भेट नोट स्पष्ट गर्नुपर्ने (${ref})`,
          manual_question: `बिरामीको छोटो प्रश्न (${ref})`,
        }[req.reason]
      : {
          verify_doctor: `Doctor link code: ${ref}`,
          low_confidence_ocr: `Unclear prescription item (${ref})`,
          pack_warning: `Pharmacy pack mismatch (${ref})`,
          allergy_conflict: `Allergy flag to confirm (${ref})`,
          visit_clarification: `Visit note clarification (${ref})`,
          manual_question: `Short check request (${ref})`,
        }[req.reason];

  const docDisplay = formatDoctorDisplayName(req.doctorName, req.language);
  if (req.language === 'ne') {
    return `नमस्कार ${docDisplay},\n[SwasthyaSathi]\n${reasonLine}\n${req.shortSummary}\nकृपया समय मिलेपछि पुष्टि गरिदिनुहोस्।`;
  }
  return `Hello ${docDisplay},\n[SwasthyaSathi]\n${reasonLine}\n${req.shortSummary}\nPlease confirm when you have a moment.`;
}

export function buildWaMeUrl(phone: string, message: string): string {
  const cleaned = cleanWhatsAppPhone(phone);
  return `https://wa.me/${cleaned}?text=${encodeURIComponent(message)}`;
}

/**
 * Sends via Supabase Edge Function (official Meta Cloud API) if enabled;
 * otherwise performs an honest wa.me handoff (opens WhatsApp so user taps Send).
 */
export async function dispatchWhatsAppAlert(req: WhatsAppAlertRequest): Promise<WhatsAppAlert> {
  const referenceCode = req.referenceCode ?? generateReferenceCode();
  const message = buildShortWhatsAppMessage({ ...req, referenceCode });
  const cleanPhone = cleanWhatsAppPhone(req.doctorPhone);

  if (isWhatsAppEdgeFnEnabled) {
    const client = getSupabaseClient();
    if (client) {
      const { data, error } = await client.functions.invoke('whatsapp-alert', {
        body: {
          to: cleanPhone,
          referenceCode,
          reason: req.reason,
          shortSummary: req.shortSummary,
        },
      });
      if (!error && data) {
        return {
          id: makeId(),
          doctorPhone: cleanPhone,
          doctorName: req.doctorName,
          reason: req.reason,
          shortSummary: req.shortSummary,
          referenceCode,
          deliveryMethod: 'cloud_api',
          status: 'sent',
          consentConfirmed: true,
          createdAt: new Date().toISOString(),
        };
      }
    }
  }

  // Honest zero-key handoff: open official wa.me chat pre-filled
  const url = buildWaMeUrl(cleanPhone, message);
  if (typeof window !== 'undefined') {
    window.open(url, '_blank', 'noopener,noreferrer');
  }

  return {
    id: makeId(),
    doctorPhone: cleanPhone,
    doctorName: req.doctorName,
    reason: req.reason,
    shortSummary: req.shortSummary,
    referenceCode,
    deliveryMethod: 'wa_me_handoff',
    status: 'opened_whatsapp',
    consentConfirmed: true,
    createdAt: new Date().toISOString(),
  };
}
