# CasaPay

CasaPay is a mobile rent payment and property management platform built for the Ghanaian rental market. Tenants can find rooms, pay rent via Mobile Money, and manage their tenancy. Landlords can track payments, manage properties and communicate with tenants — all in one app.

## Tech Stack
- React Native with TypeScript
- Expo SDK 54
- Supabase (PostgreSQL database and storage)
- Clerk (phone number authentication and OTP)
- Paystack (Mobile Money payments — MTN MoMo, Telecel Cash, AirtelTigo)

## Project Structure
- App.tsx — The entire app. All screens and navigation logic live here.
- supabase.ts — Initialises the Supabase client with the project URL and anon key.
- notifications.ts — Handles push notification registration and scheduling.
- .env — Environment variables. Not committed to GitHub.
- assets/ — App icons and images.

## How to Run Locally
1. Clone the repository: git clone https://github.com/r2trappy/casapay.git
2. Move into the folder: cd casapay
3. Install packages: npm install --legacy-peer-deps
4. Create a .env file in the root and add the environment variables listed below.
5. Start the app: npx expo start
6. Scan the QR code with Expo Go on your phone.

## Environment Variables
Create a .env file in the root of the project with these four keys. Get the values from Richard.
EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY=
CLERK_SECRET_KEY=
EXPO_PUBLIC_SUPABASE_URL=
EXPO_PUBLIC_SUPABASE_ANON_KEY=
