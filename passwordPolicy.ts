import { zxcvbn, zxcvbnOptions } from '@zxcvbn-ts/core';
import { dictionary, adjacencyGraphs } from '@zxcvbn-ts/language-common';

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 72;
export const PASSWORD_MIN_STRENGTH_SCORE = 2;

export const STRENGTH_LABELS = ['Too weak', 'Weak', 'Fair', 'Good', 'Strong'] as const;

let configured = false;
function ensureConfigured() {
  if (configured) return;
  zxcvbnOptions.setOptions({ dictionary, graphs: adjacencyGraphs });
  configured = true;
}

export type PasswordCheck = { key: string; label: string; passed: boolean };

export type PasswordEvaluation = {
  score: number;
  strengthLabel: string;
  checks: PasswordCheck[];
  isValid: boolean;
};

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
