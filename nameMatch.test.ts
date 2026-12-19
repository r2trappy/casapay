import { namesMatch, legalNameMatchesResolved, nameTokens, MIN_APPROVAL_REASON_LENGTH } from './supabase/functions/_shared/nameMatch.ts';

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

if (failures > 0) {
  console.error(`${failures} test(s) failed`);
  process.exit(1);
}
