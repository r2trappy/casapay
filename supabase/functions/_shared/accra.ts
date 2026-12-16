const ACCRA_PARTS = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Africa/Accra',
  year: 'numeric',
  month: '2-digit',
});

export function accraMonthStart(at: Date = new Date()): string {
  const parts = ACCRA_PARTS.formatToParts(at);
  const year = parts.find(p => p.type === 'year')!.value;
  const month = parts.find(p => p.type === 'month')!.value;
  return `${year}-${month}-01`;
}
