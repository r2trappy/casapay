export const MIN_APPROVAL_REASON_LENGTH = 10;

export function nameTokens(value: string | null | undefined): string[] {
  return (value ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter(Boolean)
    .sort();
}

export function namesMatch(first: string | null | undefined, second: string | null | undefined): boolean {
  const a = nameTokens(first);
  const b = nameTokens(second);
  return a.length > 0 && a.length === b.length && a.every((token, i) => token === b[i]);
}

export function legalNameMatchesResolved(
  legalFirstName: string | null | undefined,
  legalLastName: string | null | undefined,
  resolvedName: string | null | undefined,
): boolean {
  return namesMatch(`${legalFirstName ?? ''} ${legalLastName ?? ''}`, resolvedName);
}

export type LandlordNameCheck = {
  momoMatchesLegal: boolean | null;
  idMatchesLegal: boolean | null;
  agree: boolean;
};

export function checkLandlordNames(
  legalFirstName: string | null | undefined,
  legalLastName: string | null | undefined,
  momoName: string | null | undefined,
  idName: string | null | undefined,
): LandlordNameCheck {
  const momoPresent = nameTokens(momoName).length > 0;
  const idPresent = nameTokens(idName).length > 0;
  const momoMatchesLegal = momoPresent ? legalNameMatchesResolved(legalFirstName, legalLastName, momoName) : null;
  const idMatchesLegal = idPresent ? legalNameMatchesResolved(legalFirstName, legalLastName, idName) : null;
  return { momoMatchesLegal, idMatchesLegal, agree: momoMatchesLegal === true && idMatchesLegal === true };
}

export type LandlordDecision = 'approved' | 'rejected' | 'more_info';

export type LandlordDecisionInput = {
  decision: LandlordDecision;
  reason: string | null | undefined;
  idName: string | null | undefined;
  legalFirstName: string | null | undefined;
  legalLastName: string | null | undefined;
  momoName: string | null | undefined;
};

export type LandlordDecisionCheck =
  | { ok: true; reason: string; idName: string }
  | { ok: false; code: 'id_name_required' | 'name_mismatch_reason_required' | 'reason_required'; message: string };

export function validateLandlordDecision(input: LandlordDecisionInput): LandlordDecisionCheck {
  const reason = (input.reason ?? '').trim();
  const idName = (input.idName ?? '').trim().replace(/\s+/g, ' ');
  if (input.decision === 'rejected') {
    if (!reason) return { ok: false, code: 'reason_required', message: 'Enter a reason for the rejection.' };
    return { ok: true, reason, idName };
  }
  if (input.decision === 'more_info') {
    if (!reason) return { ok: false, code: 'reason_required', message: 'Enter what more information is needed.' };
    return { ok: true, reason, idName };
  }
  if (nameTokens(idName).length === 0) {
    return { ok: false, code: 'id_name_required', message: 'Enter the name as printed on the Ghana Card before approving.' };
  }
  const check = checkLandlordNames(input.legalFirstName, input.legalLastName, input.momoName, idName);
  if (check.agree) return { ok: true, reason: '', idName };
  if (reason.length < MIN_APPROVAL_REASON_LENGTH) {
    return {
      ok: false,
      code: 'name_mismatch_reason_required',
      message: `The names do not all match. Enter a reason of at least ${MIN_APPROVAL_REASON_LENGTH} characters to approve.`,
    };
  }
  return { ok: true, reason, idName };
}
