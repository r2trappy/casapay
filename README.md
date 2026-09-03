# CasaPay

CasaPay is a mobile app for rent collection and property management in Ghana. It helps tenants find rooms, request rentals, and pay rent, while landlords manage properties, rooms, tenancy, and payments from one dashboard.

## Features
- Tenant role flow and room request system
- Landlord property and room management
- Mobile Money / rent payment flow
- Clerk phone and email authentication
- Supabase-based persistence and storage
- Light and dark theme support

## Tech Stack
- Expo SDK 54
- React Native + TypeScript
- Clerk auth
- Supabase
- Paystack integration

## Quick Start
1. Clone the repo
   ```bash
   git clone https://github.com/r2trappy/casapay.git
   cd casapay
   ```
2. Install dependencies
   ```bash
   npm install
   ```
3. Create a `.env` file in the project root and add your keys:
   ```env
   EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY=
   CLERK_SECRET_KEY=
   EXPO_PUBLIC_SUPABASE_URL=
   EXPO_PUBLIC_SUPABASE_ANON_KEY=
   ```
4. Start the app
   ```bash
   npx expo start
   ```
5. Open the app with Expo Go on your phone or run on Android/iOS emulator.

## Project Notes
- Main app logic lives in `App.tsx`
- Supabase setup is in `supabase.ts`
- Notification scheduling is in `notifications.ts`
- This project is designed for local Expo development and mobile testing

## Important
Do not commit your `.env` file to GitHub. Keep secrets in your local environment only.
