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
