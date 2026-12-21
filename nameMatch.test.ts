import { namesMatch, legalNameMatchesResolved, nameTokens, MIN_APPROVAL_REASON_LENGTH, checkLandlordNames, validateLandlordDecision } from './supabase/functions/_shared/nameMatch.ts';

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

assertEqual(legalNameMatchesResolved('Richard Nii Odoi', 'Yemoh', 'RICHARD NII ODOI YEMOH'), true, 'legal first and last match the resolved name ignoring case');
assertEqual(legalNameMatchesResolved('Richard Nii Odoi', 'Yemoh', 'YEMOH RICHARD NII ODOI'), true, 'word order is ignored');
assertEqual(legalNameMatchesResolved('  Richard   Nii Odoi ', ' Yemoh  ', 'Richard Nii Odoi Yemoh'), true, 'extra spaces are ignored');
assertEqual(legalNameMatchesResolved('Richard Nii Odoi', 'Yemoh', 'LIDWAN ABUBAKARI'), false, 'a different person does not match');
assertEqual(legalNameMatchesResolved('Richard', 'Yemoh', 'RICHARD NII ODOI YEMOH'), false, 'a missing middle name does not match');
assertEqual(legalNameMatchesResolved('Richard Nii Odoi', 'Yemoh', 'Richard Yemoh'), false, 'a shorter wallet name does not match');
assertEqual(legalNameMatchesResolved('Richard', 'Yemoh', 'Richard Yemoh Junior'), false, 'an extra word in the wallet name does not match');
assertEqual(legalNameMatchesResolved('Ama', "O'Brien-Mensah", 'AMA OBRIEN MENSAH'), false, 'an apostrophe splits a word, so it is flagged for review');
assertEqual(legalNameMatchesResolved('Ama', 'Mensah-Owusu', 'Ama Mensah Owusu'), true, 'a hyphen counts as a space');
assertEqual(namesMatch('Zoë Adjei', 'ZOE ADJEI'), true, 'accents are ignored');
assertEqual(namesMatch('', ''), false, 'two empty names never match');
assertEqual(namesMatch(null, 'Richard'), false, 'a missing name never matches');
assertEqual(legalNameMatchesResolved(null, null, 'Richard Yemoh'), false, 'missing legal names never match');
assertEqual(legalNameMatchesResolved('Richard', 'Yemoh', null), false, 'a missing wallet name never matches');
assertEqual(nameTokens('b  A'), ['a', 'b'], 'tokens are lower case and sorted');
assertEqual(MIN_APPROVAL_REASON_LENGTH, 10, 'the minimum approval reason is 10 characters');

const base = { legalFirstName: 'Richard Nii', legalLastName: 'Yemoh', momoName: 'YEMOH RICHARD NII', idName: 'Richard Nii Yemoh' };
assertEqual(checkLandlordNames('Richard Nii', 'Yemoh', 'YEMOH RICHARD NII', 'Richard Nii Yemoh'), { momoMatchesLegal: true, idMatchesLegal: true, agree: true }, 'all three names agree');
assertEqual(checkLandlordNames('Richard Nii', 'Yemoh', 'YEMOH RICHARD NII', 'Richard Yemoh').agree, false, 'an ID name missing a middle name does not agree');
assertEqual(checkLandlordNames('Richard Nii', 'Yemoh', 'Someone Else', 'Richard Nii Yemoh'), { momoMatchesLegal: false, idMatchesLegal: true, agree: false }, 'a different wallet name does not agree');
assertEqual(checkLandlordNames('Richard Nii', 'Yemoh', null, '  '), { momoMatchesLegal: null, idMatchesLegal: null, agree: false }, 'missing names are unknown, never a match');
assertEqual(validateLandlordDecision({ ...base, decision: 'approved', reason: '' }), { ok: true, reason: '', idName: 'Richard Nii Yemoh' }, 'matching names approve without a reason');
assertEqual(validateLandlordDecision({ ...base, decision: 'approved', reason: 'ignored note', idName: ' Richard   Nii Yemoh ' }), { ok: true, reason: '', idName: 'Richard Nii Yemoh' }, 'a note is dropped when names match and the ID name is tidied');
assertEqual(validateLandlordDecision({ ...base, decision: 'approved', reason: '', idName: '   ' }), { ok: false, code: 'id_name_required', message: 'Enter the name as printed on the Ghana Card before approving.' }, 'approval needs the name on the ID');
assertEqual(validateLandlordDecision({ ...base, decision: 'approved', reason: '', idName: null }).ok, false, 'a missing ID name blocks approval');
const mismatch = validateLandlordDecision({ ...base, decision: 'approved', reason: 'too short', idName: 'Kofi Mensah' });
assertEqual(mismatch.ok === false && mismatch.code, 'name_mismatch_reason_required', 'a mismatched ID name needs a reason');
assertEqual(validateLandlordDecision({ ...base, decision: 'approved', reason: '123456789', idName: 'Kofi Mensah' }).ok, false, 'a 9 character reason is too short');
assertEqual(validateLandlordDecision({ ...base, decision: 'approved', reason: ' 1234567890 ', idName: 'Kofi Mensah' }), { ok: true, reason: '1234567890', idName: 'Kofi Mensah' }, 'a 10 character reason is enough');
assertEqual(validateLandlordDecision({ ...base, decision: 'approved', reason: 'Wallet is the landlord spouse', momoName: 'Other Person' }).ok, true, 'a wallet mismatch can be approved with a reason');
assertEqual(validateLandlordDecision({ ...base, decision: 'approved', reason: '', momoName: null }).ok, false, 'an unresolved wallet name needs a reason, never passes silently');
assertEqual(validateLandlordDecision({ ...base, decision: 'rejected', reason: '  ', idName: '' }).ok, false, 'rejecting needs a reason');
assertEqual(validateLandlordDecision({ ...base, decision: 'rejected', reason: ' Blurry card ', idName: '' }), { ok: true, reason: 'Blurry card', idName: '' }, 'rejecting needs no ID name');
assertEqual(validateLandlordDecision({ ...base, decision: 'more_info', reason: '' }).ok, false, 'asking for more information needs a reason');
assertEqual(validateLandlordDecision({ ...base, decision: 'more_info', reason: 'Send a clearer selfie', idName: '' }).ok, true, 'more information needs no ID name');

if (failures > 0) {
  console.error(`${failures} test(s) failed`);
  process.exit(1);
}
