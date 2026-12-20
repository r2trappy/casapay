export const formatFullName = (firstName: string | null | undefined, lastName?: string | null): string =>
  [firstName, lastName].filter(Boolean).join(' ').trim();
