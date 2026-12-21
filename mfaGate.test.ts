import { chooseGateState, canRemoveFactor, cleanCode, isValidCode, newFactorName, mfaErrorMessage, verifiedTotpFactors, unverifiedTotpFactors, qrSvgDataUri } from './src/admin/mfaGate.ts';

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

const verified = (id: string) => ({ id, factor_type: 'totp', status: 'verified' });
const unverified = (id: string) => ({ id, factor_type: 'totp', status: 'unverified' });

assertEqual(chooseGateState([], 'aal1'), 'enroll', 'no factors at aal1 enrols');
assertEqual(chooseGateState([], 'aal2'), 'enroll', 'no factors at aal2 still enrols');
assertEqual(chooseGateState(null, 'aal1'), 'enroll', 'null factors enrol');
assertEqual(chooseGateState(undefined, null), 'enroll', 'undefined factors enrol');
assertEqual(chooseGateState([unverified('a')], 'aal1'), 'enroll', 'only an unverified factor enrols');
assertEqual(chooseGateState([unverified('a')], 'aal2'), 'enroll', 'only an unverified factor at aal2 enrols');
assertEqual(chooseGateState([verified('a')], 'aal1'), 'challenge', 'verified factor at aal1 asks for a code');
assertEqual(chooseGateState([verified('a')], null), 'challenge', 'verified factor with unknown level asks for a code');
assertEqual(chooseGateState([verified('a')], undefined), 'challenge', 'verified factor with undefined level asks for a code');
assertEqual(chooseGateState([verified('a')], 'aal3'), 'challenge', 'unknown level asks for a code');
assertEqual(chooseGateState([verified('a')], 'aal2'), 'ready', 'verified factor at aal2 is ready');
assertEqual(chooseGateState([verified('a'), unverified('b')], 'aal2'), 'ready', 'a leftover unverified factor does not block aal2');
assertEqual(chooseGateState([unverified('b'), verified('a')], 'aal1'), 'challenge', 'a leftover unverified factor does not block the challenge');
assertEqual(chooseGateState([{ id: 'p', factor_type: 'phone', status: 'verified' }], 'aal2'), 'enroll', 'a verified phone factor does not count');

assertEqual(verifiedTotpFactors([verified('a'), unverified('b')]).map(f => f.id), ['a'], 'verified filter');
assertEqual(unverifiedTotpFactors([verified('a'), unverified('b')]).map(f => f.id), ['b'], 'unverified filter');

assertEqual(canRemoveFactor([verified('a')], 'a'), false, 'the last verified factor cannot be removed');
assertEqual(canRemoveFactor([verified('a'), unverified('b')], 'a'), false, 'an unverified extra does not make the only verified factor removable');
assertEqual(canRemoveFactor([verified('a'), verified('b')], 'a'), true, 'one of two verified factors can be removed');
assertEqual(canRemoveFactor([verified('a'), verified('b')], 'zzz'), false, 'an unknown factor id cannot be removed');
assertEqual(canRemoveFactor([], 'a'), false, 'no factors means nothing to remove');
assertEqual(canRemoveFactor(null, 'a'), false, 'null factors means nothing to remove');

assertEqual(cleanCode(' 123 456 '), '123456', 'spaces are stripped from a code');
assertEqual(isValidCode('123456'), true, 'six digits are valid');
assertEqual(isValidCode('123 456'), true, 'six digits with a space are valid');
assertEqual(isValidCode('12345'), false, 'five digits are not valid');
assertEqual(isValidCode('1234567'), false, 'seven digits are not valid');
assertEqual(isValidCode('12345a'), false, 'letters are not valid');
assertEqual(isValidCode(''), false, 'empty is not valid');

assertEqual(newFactorName(1000, 0.5) === newFactorName(1001, 0.5), false, 'names differ across time');
assertEqual(newFactorName(1000, 0.1) === newFactorName(1000, 0.9), false, 'names differ across random values');
assertEqual(newFactorName(1000, 0.5).startsWith('Authenticator '), true, 'name is friendly');

assertEqual(mfaErrorMessage({ code: 'mfa_verification_failed' }, 'x').includes('not correct'), true, 'wrong code message');
assertEqual(mfaErrorMessage({ code: 'mfa_challenge_expired' }, 'x').includes('timed out'), true, 'expired challenge message');
assertEqual(mfaErrorMessage({ status: 429 }, 'x').includes('Too many'), true, 'rate limit message');
assertEqual(mfaErrorMessage({ code: 'something_odd', message: 'raw db text' }, 'Safe fallback'), 'Safe fallback', 'unknown errors use the fallback, never raw text');
assertEqual(mfaErrorMessage(null, 'Safe fallback'), 'Safe fallback', 'null error uses the fallback');

const rawSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><path fill="#000" d="M0 0h1v1z"/></svg>';
const encodedUri = 'data:image/svg+xml;utf8,' + encodeURIComponent(rawSvg);
assertEqual(qrSvgDataUri('data:image/svg+xml;utf-8,' + rawSvg), encodedUri, 'qr raw utf-8 data uri is encoded');
assertEqual(qrSvgDataUri('data:image/svg+xml;utf8,' + encodeURIComponent(rawSvg)), encodedUri, 'qr already encoded is not double encoded');
assertEqual(qrSvgDataUri('data:image/svg+xml;base64,' + Buffer.from(rawSvg).toString('base64')), encodedUri, 'qr base64 is decoded');
assertEqual(qrSvgDataUri(rawSvg), encodedUri, 'qr bare svg text is encoded');
assertEqual(qrSvgDataUri(''), '', 'qr empty gives empty');
assertEqual(qrSvgDataUri(null), '', 'qr null gives empty');
assertEqual(qrSvgDataUri('data:image/png;base64,AAAA'), '', 'qr non svg gives empty');

if (failures > 0) {
  console.error(`${failures} test(s) failed`);
  process.exit(1);
}
