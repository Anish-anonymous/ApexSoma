# ApexSoma — Production Web & PWA Starter (Vite + Tailwind + Supabase)

Modular production starter for **ApexSoma**:
- **Real Server-Enforced Auth & Admin:** Supabase Auth (Google OAuth 2.0 + Email OTP) + PostgreSQL RLS (`is_admin()`). Zero hardcoded admin emails in frontend code.
- **Hardened Import & XSS Protection:** Strict field whitelist in `src/lib/security.js`, `escapeHtml()` on all dynamic UI and `<option>` strings, and client-side EXIF/GPS stripping on meal photos.
- **True "Never Miss Twice" Streak Engine:** Computed directly from `calendarLogs` (`src/lib/streak.js`), allowing 1 missed day and resetting on 2 consecutive missed days, backed by a PostgreSQL trigger blocking past/future backdating.
- **Real AI Integrations (No Fake Heuristics):** `@mediapipe/tasks-vision` `PoseLandmarker` for joint-angle rep tracking (`src/lib/pose.js`), plus a JWT-authenticated, rate-limited Supabase Edge Function (`supabase/functions/scan-meal/index.ts`) for Gemini Vision meal estimation.
- **Real PWA & Smart Notifications:** Compiled Tailwind CSS via Vite, base-path-aware web manifest and offline Service Worker, stripped optimized PNG icons (`192x192`, `512x512`), and Web Notifications respecting Office/Sleep Quiet Hours.
- **Full Accessibility, Sex-Aware BMR, Imperial Inputs & Key-Based i18n:** Male/Female Mifflin-St Jeor (`+5` / `-161`), aligned `16+` age floor, true `lbs`/`in` input conversion, 6-language key-based i18n (with Arabic RTL), and ARIA dialog attributes.
- **Complete Daily Training & Progress Tools:** Four-day gym/home plans for every training goal, exercise completion and load/reps notes, rest timer, date-reset daily anchors, weekly weight/waist check-ins, and an illustrative 12-week target chart.
- **More Flexible Nutrition Logging:** Custom meals, one-tap clearing of today's entries, seven-day meal history, global food options, and EXIF-stripped photo estimates. Low-appetite/reset modes do not lower calorie targets.
- **Supportive Eating SOS:** A brief non-clinical prompt discourages compensatory fasting/exercise and points users toward qualified support when needed.

## Current Launch Scope
- Supabase sign-in verifies a server-managed profile and role. The Settings dialog displays the signed-in email and lets account holders update their unique username; display name, profile settings, workout selections/progress, daily anchors, body check-ins, meals, and activity calendar records sync to the signed-in user's private account. Guest data remains on that device. On first sign-in, guest records merge into that account.
- Calendar writes are server-restricted to the current day to prevent backdating. Previously synced records remain readable across devices; legacy local-only past entries remain on their original device.
- The role-gated Admin Console supports challenge and recognition CRUD, scheduled challenges, entry search/status/pagination/CSV export, broadcast preview, operational KPIs, and an optional guest preview. Challenge entries remain private to their entrant and admins.
- Admins can manage the public food catalog and Supabase-backed workout templates with validated JSON bulk import; bundled catalogs remain as a fallback until templates are imported.
- Photo scanning requires a deployed Edge Function, `GEMINI_API_KEY`, an authenticated user, and a configured Supabase project. Without these, users can still log dishes manually.

## Quick Start
```bash
npm install
cp .env.example .env
# Fill in VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in .env
npm run dev
npm test
npm run build
```

## GitHub Pages Deployment
1. Push the `main` branch to a GitHub repository and set **Settings → Pages → Build and deployment → Source** to **GitHub Actions**.
2. In **Settings → Secrets and variables → Actions**, add the `VITE_SUPABASE_URL` repository variable and `VITE_SUPABASE_ANON_KEY` repository secret. The URL and anon/publishable key are used by the browser; never add a Supabase service-role key to GitHub Pages.
3. Push to `main` or run **Actions → Build and deploy to GitHub Pages → Run workflow**. The workflow tests and builds the site with the repository subpath configured automatically.

## Supabase Setup
1. In Supabase, paste `supabase/schema.sql` into the SQL Editor and run it once. For an existing installation, apply the migrations in `supabase/migrations/` in filename order. The `20261217000000_admin_management.sql` migration adds scheduled challenge fields, entry statuses, admin audit metadata, and the workout template table; the expanded Admin Console requires this migration. Enable **Google OAuth** and **Email OTP** under Authentication → Providers if those sign-in methods are required.
2. Set the Supabase Auth **Site URL** to `https://OWNER.github.io/REPOSITORY/` and add that URL to the redirect URL allowlist. Keep a localhost redirect pattern such as `http://localhost:5173/**` for local development.
3. **Promote Yourself to Admin (Server-Side Only):** After signing up once (the profile trigger creates the profile), run:
   ```sql
   update public.profiles set role = 'admin' where username = 'your_username';
   ```
4. **Deploy Meal Vision Edge Function (optional):**
   ```bash
   supabase secrets set GEMINI_API_KEY=your_gemini_api_key
   supabase functions deploy scan-meal
   ```
