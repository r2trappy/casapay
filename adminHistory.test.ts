import { buildHistory, type HistoryRow } from './src/admin/history.ts';

let failures = 0;
function assertEqual(actual: unknown, expected: unknown, label: string) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) {
    failures++;
    console.error(`not ok - ${label}\n  expected ${e}\n  actual   ${a}`);
  } else {
    console.log(`ok - ${label}`);
  }
}

const row = (over: Partial<HistoryRow>): HistoryRow => ({
  entry_key: 'a-1',
  entry_type: 'access',
  action: 'view_document',
  admin_email: 'admin@casarentpay.app',
  reason: null,
  id_name: null,
  detail: null,
  created_at: '2026-12-21T10:00:00Z',
  ...over,
});

assertEqual(buildHistory(null), [], 'no rows gives an empty history');
assertEqual(buildHistory(undefined), [], 'undefined gives an empty history');

const merged = buildHistory([
  row({ entry_key: 'a-1', action: 'reveal_ghana_card', created_at: '2026-12-21T09:00:00Z' }),
  row({ entry_key: 'd-1', entry_type: 'decision', action: 'more_info', reason: 'Send a clearer selfie', id_name: 'Richard Yemoh', created_at: '2026-12-21T11:00:00Z' }),
  row({ entry_key: 'a-2', action: 'view_document', detail: 'selfie', created_at: '2026-12-21T10:00:00Z' }),
]);
assertEqual(merged.map(e => e.key), ['d-1', 'a-2', 'a-1'], 'decisions and access entries are merged newest first');
assertEqual(merged[0], { key: 'd-1', kind: 'decision', title: 'Requested more information', adminEmail: 'admin@casarentpay.app', reason: 'Send a clearer selfie', idName: 'Richard Yemoh', at: '2026-12-21T11:00:00Z' }, 'a decision carries its reason and ID name');
assertEqual(merged[1].title, 'Viewed selfie', 'a document view names the document');
assertEqual(merged[2].title, 'Revealed the full Ghana Card number', 'a reveal is labelled');
assertEqual(merged[2].reason, null, 'an access entry has no reason');

const ties = buildHistory([
  row({ entry_key: 'a-5', created_at: '2026-12-21T10:00:00Z' }),
  row({ entry_key: 'a-9', created_at: '2026-12-21T10:00:00Z' }),
  row({ entry_key: 'a-7', created_at: '2026-12-21T10:00:00Z' }),
]);
assertEqual(ties.map(e => e.key), ['a-9', 'a-7', 'a-5'], 'equal times are ordered by key so the order is stable');

const input = [row({ entry_key: 'a-1', created_at: '2026-12-20T10:00:00Z' }), row({ entry_key: 'a-2', created_at: '2026-12-21T10:00:00Z' })];
buildHistory(input);
assertEqual(input.map(r => r.entry_key), ['a-1', 'a-2'], 'the input array is not reordered');

assertEqual(buildHistory([row({ action: 'approved', entry_type: 'decision', reason: '   ', admin_email: null })])[0], { key: 'a-1', kind: 'decision', title: 'Approved', adminEmail: 'Unknown admin', reason: null, idName: null, at: '2026-12-21T10:00:00Z' }, 'blank reasons and missing emails are tidied');
assertEqual(buildHistory([row({ action: 'view_document', detail: 'mystery' })])[0].title, 'Viewed mystery', 'an unknown document type is shown as is');
assertEqual(buildHistory([row({ action: 'something_new' })])[0].title, 'something_new', 'an unknown action is shown as is');

if (failures > 0) {
  console.error(`${failures} test(s) failed`);
  process.exit(1);
}
