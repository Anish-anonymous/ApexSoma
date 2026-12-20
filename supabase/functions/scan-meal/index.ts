// Supabase Edge Function (Deno): Authenticated Meal Photo Vision Proxy
// Deploy with: supabase functions deploy scan-meal
// Set secret:  supabase secrets set GEMINI_API_KEY=your_key_here

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.46.1';

const ALLOWED_ORIGINS = new Set([
  'https://anish-anonymous.github.io',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  ...(Deno.env.get('ALLOWED_ORIGIN') ? [Deno.env.get('ALLOWED_ORIGIN')!] : [])
]);

function getCorsHeaders(req: Request) {
  const origin = req.headers.get('Origin') || '';
  const allowedOrigin = ALLOWED_ORIGINS.has(origin) ? origin : 'https://anish-anonymous.github.io';
  return {
    'Access-Control-Allow-Origin': allowedOrigin,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin'
  };
}

const MAX_SCANS_PER_HOUR = 15;

Deno.serve(async (req: Request) => {
  const corsHeaders = getCorsHeaders(req);
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), { status: 405, headers: corsHeaders });
  }

  try {
    // 1. Verify Supabase JWT
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return new Response(JSON.stringify({ error: 'Authentication required' }), { status: 401, headers: corsHeaders });
    }
    const supabase = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_ANON_KEY') ?? '',
      { global: { headers: { Authorization: authHeader } } }
    );
    const { data: { user }, error: authErr } = await supabase.auth.getUser();
    if (authErr || !user) {
      return new Response(JSON.stringify({ error: 'Invalid session' }), { status: 401, headers: corsHeaders });
    }

    // 1b. Enforce 7-day Trial or Active Pro plan
    const { data: hasPlan, error: planErr } = await supabase.rpc('has_active_plan', {
      p_uid: user.id
    });
    if (planErr) {
      console.error('scan-meal plan check error:', planErr.message);
      return new Response(JSON.stringify({ error: 'Could not verify subscription status' }), { status: 500, headers: corsHeaders });
    }
    if (!hasPlan) {
      return new Response(
        JSON.stringify({
          error: 'Your 7-day free trial has ended. Upgrade to Pro to keep using AI Meal Photo Scan.',
          code: 'PLAN_EXPIRED'
        }),
        { status: 403, headers: corsHeaders }
      );
    }

    // 2. Durable Rate Limit per User via Postgres RPC
    const { data: allowed, error: quotaErr } = await supabase.rpc('check_and_increment_scan_quota', {
      p_max_per_hour: MAX_SCANS_PER_HOUR
    });
    if (quotaErr) {
      console.error('scan-meal quota check error:', quotaErr.message);
      return new Response(JSON.stringify({ error: 'Could not verify scan quota' }), { status: 500, headers: corsHeaders });
    }
    if (!allowed) {
      return new Response(JSON.stringify({ error: 'Hourly scan limit reached. Try again later.' }), { status: 429, headers: corsHeaders });
    }

    // 3. Validate base64 JPEG payload (EXIF already stripped client-side)
    const { imageBase64 } = await req.json();
    if (!imageBase64 || typeof imageBase64 !== 'string' || imageBase64.length > 1_500_000 || !/^[A-Za-z0-9+/=]+$/.test(imageBase64)) {
      return new Response(JSON.stringify({ error: 'Invalid or oversized image' }), { status: 400, headers: corsHeaders });
    }

    const geminiKey = Deno.env.get('GEMINI_API_KEY');
    if (!geminiKey) {
      return new Response(JSON.stringify({ error: 'Vision API key not configured on server' }), { status: 503, headers: corsHeaders });
    }

    const resp = await fetch(
      'https://generativelanguage.googleapis.com/v1/interactions',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': geminiKey,
          'Api-Revision': '2026-05-20'
        },
        body: JSON.stringify({
          model: 'gemini-3.5-flash-lite',
          store: false,
          input: [
            { type: 'image', mime_type: 'image/jpeg', data: imageBase64 },
            {
              type: 'text',
              text: 'Estimate the food and portion visible in this photo. Return realistic calories, protein, carbs, fat (grams), and a brief portion_note (e.g. "1 medium bowl, ~250g").'
            }
          ],
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                name: { type: 'string' },
                portion_note: { type: 'string' },
                kcal: { type: 'integer' },
                pro: { type: 'integer' },
                carb: { type: 'integer' },
                fat: { type: 'integer' },
                confidence: { type: 'string', enum: ['low', 'medium', 'high'] }
              },
              required: ['name', 'portion_note', 'kcal', 'pro', 'carb', 'fat', 'confidence']
            }
          }
        })
      }
    );

    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      console.error('Gemini Interactions API error:', resp.status, errText.slice(0, 300));
      return new Response(JSON.stringify({ error: 'Meal vision service temporarily unavailable.' }), { status: 502, headers: corsHeaders });
    }

    const payload = await resp.json();
    const modelTexts = (Array.isArray(payload?.steps) ? payload.steps : [])
      .filter((step: { type?: string }) => step?.type === 'model_output')
      .flatMap((step: { content?: Array<{ type?: string; text?: string }> }) => step?.content || [])
      .filter((part: { type?: string; text?: string }) => part?.type === 'text' && typeof part.text === 'string')
      .map((part: { text: string }) => part.text);
    const rawText = modelTexts.join('\n').trim();
    const jsonMatch = rawText.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      return new Response(JSON.stringify({ error: 'Could not parse meal estimate' }), { status: 422, headers: corsHeaders });
    }

    const parsed = JSON.parse(jsonMatch[0]);
    return new Response(JSON.stringify({
      name: String(parsed.name || 'Estimated Meal').slice(0, 80),
      portion_note: String(parsed.portion_note || '').slice(0, 100),
      kcal: Math.max(0, Math.min(3500, Math.round(Number(parsed.kcal) || 0))),
      pro: Math.max(0, Math.min(250, Math.round(Number(parsed.pro) || 0))),
      carb: Math.max(0, Math.min(400, Math.round(Number(parsed.carb) || 0))),
      fat: Math.max(0, Math.min(200, Math.round(Number(parsed.fat) || 0))),
      confidence: ['low', 'medium', 'high'].includes(parsed.confidence) ? parsed.confidence : 'medium'
    }), { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  } catch (err) {
    return new Response(JSON.stringify({ error: 'Scan failed', detail: String(err) }), { status: 500, headers: corsHeaders });
  }
});