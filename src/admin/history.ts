export type HistoryRow = {
  entry_key: string;
  entry_type: string;
  action: string;
  admin_email: string | null;
  reason: string | null;
  id_name: string | null;
  detail: string | null;
  created_at: string;
};

export type HistoryEntry = {
  key: string;
  kind: 'decision' | 'access';
  title: string;
  adminEmail: string;
  reason: string | null;
  idName: string | null;
  at: string;
};

const DOCUMENT_LABELS: Record<string, string> = {
  card_front: 'Ghana Card front',
  card_back: 'Ghana Card back',
  selfie: 'selfie',
  ownership: 'proof of ownership',
};

const titleFor = (row: HistoryRow): string => {
  switch (row.action) {
    case 'approved': return 'Approved';
    case 'rejected': return 'Rejected';
    case 'more_info': return 'Requested more information';
    case 'reveal_ghana_card': return 'Revealed the full Ghana Card number';
    case 'view_document': return `Viewed ${row.detail ? (DOCUMENT_LABELS[row.detail] ?? row.detail) : 'a document'}`;
    default: return row.action;
  }
};

const time = (value: string): number => {
  const ms = new Date(value).getTime();
  return Number.isNaN(ms) ? 0 : ms;
};

export function buildHistory(rows: readonly HistoryRow[] | null | undefined): HistoryEntry[] {
  return [...(rows ?? [])]
    .sort((a, b) => time(b.created_at) - time(a.created_at) || (a.entry_key < b.entry_key ? 1 : a.entry_key > b.entry_key ? -1 : 0))
    .map(row => ({
      key: row.entry_key,
      kind: row.entry_type === 'decision' ? 'decision' : 'access',
      title: titleFor(row),
      adminEmail: row.admin_email ?? 'Unknown admin',
      reason: row.reason && row.reason.trim() ? row.reason.trim() : null,
      idName: row.id_name && row.id_name.trim() ? row.id_name.trim() : null,
      at: row.created_at,
    }));
}
