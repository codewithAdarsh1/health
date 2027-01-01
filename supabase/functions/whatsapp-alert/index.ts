// Supabase Edge Function: official Meta WhatsApp Business Cloud API alert relay.
// Deploy with: supabase functions deploy whatsapp-alert
// Set server-only secrets via: supabase secrets set WHATSAPP_TOKEN=... WHATSAPP_PHONE_NUMBER_ID=... WHATSAPP_API_VERSION=v22.0 WHATSAPP_TEMPLATE_NAME=...

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return new Response(JSON.stringify({ error: 'Missing Authorization header' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
    const userClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });

    const { data: userData, error: userErr } = await userClient.auth.getUser();
    if (userErr || !userData.user) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const body = await req.json() as {
      to?: string;
      referenceCode?: string;
      reason?: string;
      shortSummary?: string;
    };

    const to = (body.to ?? '').replace(/[^\d]/g, '');
    const referenceCode = (body.referenceCode ?? '').slice(0, 16);
    if (!to || !referenceCode) {
      return new Response(JSON.stringify({ error: 'Invalid recipient or referenceCode' }), {
        status: 422,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const waToken = Deno.env.get('WHATSAPP_TOKEN');
    const waPhoneId = Deno.env.get('WHATSAPP_PHONE_NUMBER_ID');
    const waVersion = Deno.env.get('WHATSAPP_API_VERSION') ?? 'v22.0';
    const waTemplate = Deno.env.get('WHATSAPP_TEMPLATE_NAME');

    if (!waToken || !waPhoneId || !waTemplate) {
      return new Response(JSON.stringify({ error: 'WhatsApp Cloud API secrets not configured' }), {
        status: 503,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // Send ONLY an approved short template containing referenceCode (zero sensitive medical dump)
    const metaRes = await fetch(`https://graph.facebook.com/${waVersion}/${waPhoneId}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${waToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to,
        type: 'template',
        template: {
          name: waTemplate,
          language: { code: 'en' },
          components: [
            {
              type: 'body',
              parameters: [{ type: 'text', text: referenceCode }],
            },
          ],
        },
      }),
    });

    if (!metaRes.ok) {
      const errText = await metaRes.text();
      return new Response(JSON.stringify({ error: 'WhatsApp API error', details: errText }), {
        status: 502,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const payload = await metaRes.json();
    return new Response(JSON.stringify({ ok: true, id: payload.messages?.[0]?.id ?? null }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : 'Server error' }),
      {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      },
    );
  }
});
