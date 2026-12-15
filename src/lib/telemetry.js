import { isCloudConfigured, supabase } from './supabase.js';

/**
 * Fires a lightweight, non-blocking usage event to Supabase analytics_events.
 * Never throws or blocks user interactions if offline or unconfigured.
 */
export function trackEvent(eventName, props = {}, userId = null) {
  if (!isCloudConfigured || !supabase) return;
  const name = String(eventName || '').trim().slice(0, 60);
  if (!name) return;
  const safeProps = props && typeof props === 'object' && !Array.isArray(props)
    ? Object.fromEntries(
        Object.entries(props)
          .slice(0, 10)
          .map(([k, v]) => [String(k).slice(0, 32), typeof v === 'string' ? v.slice(0, 80) : v])
      )
    : {};
  void supabase
    .from('analytics_events')
    .insert({ user_id: userId || null, event_name: name, props: safeProps })
    .then(() => {}, () => {});
}
