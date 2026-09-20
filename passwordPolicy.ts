// Single source of truth for the password rules shown in the UI - kept in
// sync with what Clerk actually enforces so the two can never drift.
//
// These constants were read directly from the live Clerk instance's own
// environment config (window.Clerk.__unstable__environment.userSettings
// .passwordSettings), not guessed or copied from generic advice:
//   min_length: 8, max_length: 72
//   require_lowercase / require_uppercase / require_numbers /
//     require_special_char: all false - Clerk does NOT require specific
//     character classes on this instance
//   show_zxcvbn: true, min_zxcvbn_strength: 2 (of a 0-4 scale) - strength
//     is judged holistically via zxcvbn, not a character-class checklist
//   disable_hibp: false, enforce_hibp_on_sign_in: true - passwords are
//     checked against the Have I Been Pwned breach database, both at
//     sign-up and sign-in
//
// The strength score below is computed with @zxcvbn-ts/core +
// @zxcvbn-ts/language-common - the exact same library (and the same
// dictionary/adjacency-graph data, no extra language pack) that Clerk's own
// client bundles internally for its live strength meter (confirmed via
// @clerk/clerk-js's package.json). Using the identical library, not a
// reimplementation, is what keeps this from silently drifting out of sync
// with Clerk's real server-side check over time.
//
// The one rule that genuinely can't be checked client-side is the HIBP
// breach check itself - Clerk doesn't expose a "check this password"
// endpoint separate from actually attempting sign-up, and hammering a
// public breach-check API on every keystroke would be both slow and a
// privacy overreach. That one is surfaced as an informational note, and
// enforced (with a specific error message - see clerkErrorMessage.ts) only
// at actual submission time, which is the same moment Clerk itself checks it.
import { zxcvbn, zxcvbnOptions } from '@zxcvbn-ts/core';
import { dictionary, adjacencyGraphs } from '@zxcvbn-ts/language-common';

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 72;
export const PASSWORD_MIN_STRENGTH_SCORE = 2; // zxcvbn score, 0 (worst) - 4 (best)
export const PASSWORD_BREACH_NOTE = 'Checked against known data breaches when you submit.';

export const STRENGTH_LABELS = ['Too weak', 'Weak', 'Fair', 'Good', 'Strong'] as const;

let configured = false;
function ensureConfigured() {
  if (configured) return;
  zxcvbnOptions.setOptions({ dictionary, graphs: adjacencyGraphs });
  configured = true;
}

export type PasswordCheck = { key: string; label: string; passed: boolean };

export type PasswordEvaluation = {
  score: number; // 0-4, only meaningful once length > 0
  strengthLabel: string;
  checks: PasswordCheck[];
  isValid: boolean;
};

// Never logs or returns the password itself - only derived pass/fail state.
export function evaluatePassword(password: string): PasswordEvaluation {
  ensureConfigured();
  const lengthOk = password.length >= PASSWORD_MIN_LENGTH && password.length <= PASSWORD_MAX_LENGTH;
  const score = password.length > 0 ? zxcvbn(password).score : 0;
  const strengthOk = password.length > 0 && score >= PASSWORD_MIN_STRENGTH_SCORE;
  return {
    score,
    strengthLabel: STRENGTH_LABELS[score],
    checks: [
      { key: 'length', label: `At least ${PASSWORD_MIN_LENGTH} characters`, passed: lengthOk },
      { key: 'strength', label: `Not easily guessable (${STRENGTH_LABELS[PASSWORD_MIN_STRENGTH_SCORE]} or better)`, passed: strengthOk },
    ],
    isValid: lengthOk && strengthOk,
  };
}
