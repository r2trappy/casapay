export const maskGhanaCard = (value: string | null | undefined): string => {
  if ((value ?? '').includes('•')) return value as string;
  const match = /^([A-Z]{3})-(\d{9})-(\d)$/i.exec((value ?? '').trim());
  if (!match) return value ? '•••••••••••••' : 'Not provided';
  return `${match[1].toUpperCase()}-•••••${match[2].slice(5)}-${match[3]}`;
};
