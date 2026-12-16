# CasaRentPay

CasaRentPay is a web app (live at https://casarentpay.app) for rent collection and property management in Ghana. It helps tenants find rooms, request rentals, and pay rent, while landlords manage properties, rooms, tenancy, and payments from one dashboard.

## Features
- Tenant role flow and room request system
- Landlord property and room management
- Mobile Money / rent payment flow
- Supabase Auth: email and password sign-up with an 8-digit email code, sign-in, and password reset
- Supabase-based persistence and storage

## Tech Stack
- Expo SDK 57, exported for the web with `npx expo export --platform web`
- React Native (react-native-web) + TypeScript
- Supabase (Auth, database, storage, Edge Functions)
- Paystack integration

## Quick Start
1. Clone the repo
   ```bash
   git clone https://github.com/r2trappy/casapay.git
   cd casapay
   ```
2. Install dependencies
   ```bash
   npm install --legacy-peer-deps
   ```
3. Create a `.env` file in the project root and add your keys:
   ```env
   EXPO_PUBLIC_SUPABASE_URL=
   EXPO_PUBLIC_SUPABASE_ANON_KEY=
   EXPO_PUBLIC_PAYSTACK_PUBLIC_KEY=
   ```
   These are the client-side keys the Expo app itself reads (`EXPO_PUBLIC_`
   values are compiled into the app bundle - never put a real secret behind
   that prefix). `PAYSTACK_SECRET_KEY` may also live in `.env` but isn't
   read by any app code - the live `PAYSTACK_SECRET_KEY` the app actually
   uses is a separate, server-side Supabase Edge Function secret (see
   below), not this file.
4. Start the app
   ```bash
   npx expo start
   ```
5. Press `w` in the Expo terminal, or run `npx expo start --web`, to open the app in your browser.

## Backend (Supabase) secrets
The Edge Functions in `supabase/functions/` run server-side and read their
own secrets from Supabase's secret store, set via the Supabase CLI - not
from this repo's `.env`:
```bash
supabase secrets set PAYSTACK_SECRET_KEY=sk_live_...
supabase secrets set ARKESEL_API_KEY=...
supabase secrets set ARKESEL_SENDER_ID=...
supabase secrets set CRON_SECRET=...
```
Authentication is Supabase Auth: set the email OTP length to 6 and the
confirm-signup and reset-password email templates to send `{{ .Token }}`
in the dashboard (Authentication).
`supabase secrets list` shows what's currently set (names only, not values).
Schema changes go through `supabase/migrations/` (`supabase db push
--linked`) - never edit the schema by hand in the Table Editor; see
`docs/engineering-standards.md` for why.

## Testing, linting, formatting
```bash
npm test           # runs rentBalance.test.ts - the rent/partial-payment balance math
npm run lint        # ESLint (eslint-config-expo)
npm run format:check  # Prettier, check only
npm run format       # Prettier, writes changes
npx tsc --noEmit     # TypeScript, no build output
```

## Privacy Policy and Terms (public pages)
`legal.ts` is the single source for both the in-app legal screen and the
public web pages the app stores require:
```bash
npm run build:legal                  # -> legal-site/ (fails while [PLACEHOLDERS] remain)
npm run build:legal -- --allow-draft # preview build, marked as draft
```
Deploy `legal-site/` to any static host and put the `privacy.html` URL in
App Store Connect and the Play Console. After editing `legal.ts`, rebuild
and redeploy so the site matches the app.

## Project Notes
- Main app logic lives in `App.tsx`
- Supabase setup is in `supabase.ts`
- Notification scheduling is in `notifications.ts`
- Auth state lives in `auth.tsx` (AuthProvider); the password policy
  (`passwordPolicy.ts`), auth error messages (`authErrors.ts`), and
  Supabase error messages (`supabaseErrors.ts`) are each a single source of
  truth, imported by `App.tsx` rather than duplicated inline
- Engineering standards and the latest audit against them live in `docs/`
- This project is deployed as a web app; Vercel builds it from `main` on every push

## Important
Do not commit your `.env` file to GitHub. Keep secrets in your local environment only.
