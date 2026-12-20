import { stripExifToJpegBase64 } from './security.js';
import { supabase } from './supabase.js';

export async function scanMealPhoto(file) {
  const { dataUrl, base64 } = await stripExifToJpegBase64(file, 640);
  const proxyUrl = import.meta.env.VITE_VISION_PROXY_URL
    || (import.meta.env.VITE_SUPABASE_URL ? `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/scan-meal` : '');

  if (!supabase || !proxyUrl) {
    return {
      mode: 'manual',
      previewUrl: dataUrl,
      message: 'Cloud Vision API is not connected yet. Select the matching dish manually below.'
    };
  }

  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.access_token) {
    return {
      mode: 'manual',
      previewUrl: dataUrl,
      message: 'Sign in to use AI Meal Photo Scanning, or pick the dish manually below.'
    };
  }

  const resp = await fetch(proxyUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.access_token}`
    },
    body: JSON.stringify({ imageBase64: base64 })
  });

  if (!resp.ok) {
    const err = await resp.json().catch(() => ({}));
    return {
      mode: 'manual',
      code: err.code || null,
      previewUrl: dataUrl,
      message: err.error || 'Vision scan unavailable. Select the dish manually below.'
    };
  }

  const estimate = await resp.json();
  return { mode: 'ai', previewUrl: dataUrl, estimate };
}