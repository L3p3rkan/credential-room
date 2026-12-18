import assert from 'node:assert/strict';
import test from 'node:test';
import {
  extractPdfPageText,
  findCandidateIssueDate,
  findCandidateTitle,
  normalizeCandidateDate,
} from './credential-recognition.ts';

test('joins the text items of a searchable PDF into recognition lines', () => {
  const text = extractPdfPageText([
    { str: 'CERTIFICATE OF COMPLETION', transform: [1, 0, 0, 1, 72, 720], hasEOL: true },
    { str: 'Issue date: March 5, 2026', transform: [1, 0, 0, 1, 72, 680], hasEOL: true },
    { str: 'Expiration date: March 5, 2028', transform: [1, 0, 0, 1, 72, 640], hasEOL: true },
  ]);

  assert.equal(findCandidateTitle(text), 'CERTIFICATE OF COMPLETION');
  assert.equal(findCandidateIssueDate(text), '2026-03-05');
});

test('recognizes a printed certificate title and prefers its issue date to expiry', () => {
  const text = [
    'Graland Training Office',
    'CERTIFICATE OF COMPLETION',
    'Presented to Avery Example',
    'Issue date: March 5, 2026',
    'Expiration date: March 5, 2028',
  ].join('\n');

  assert.equal(findCandidateTitle(text), 'CERTIFICATE OF COMPLETION');
  assert.equal(findCandidateIssueDate(text), '2026-03-05');
});

test('recognizes a title and issue date from OCR-like certificate text', () => {
  const ocrText = [
    'COURSE: CPR AND AED',
    'AWARDED TO: Avery Example',
    'ISSUED ON 12 February 2026',
    'VALID UNTIL 12 February 2028',
  ].join('\n');

  assert.equal(findCandidateTitle(ocrText), 'CPR AND AED');
  assert.equal(findCandidateIssueDate(ocrText), '2026-02-12');
});

test('matches date labels that OCR separates onto nearby lines', () => {
  const ocrText = [
    'ISSUE DATE:',
    '04/05/2026',
    'EXPIRATION DATE:',
    '04/05/2028',
  ].join('\n');

  assert.equal(findCandidateIssueDate(ocrText), '2026-04-05');
});

test('uses U.S. month/day order for ambiguous numeric dates and supports older certificates', () => {
  assert.equal(findCandidateIssueDate('Issued: 04/05/2018'), '2018-04-05');
  assert.equal(normalizeCandidateDate('15/02/2018'), '2018-02-15');
});

test('does not mistake a recipient or issuer for a qualification title', () => {
  const text = [
    'Graland Training Provider',
    'Presented to Jane Example',
    'Issue date: April 2, 2026',
  ].join('\n');

  assert.equal(findCandidateTitle(text), null);
  assert.equal(findCandidateIssueDate(text), '2026-04-02');
});

test('returns no suggestions when document text is missing or ambiguous', () => {
  assert.equal(findCandidateTitle('Graland Country Day School\nJane Example'), null);
  assert.equal(findCandidateIssueDate('Expiration date: 01/02/2028'), null);
  assert.equal(findCandidateIssueDate('Issue date: February 30, 2026'), null);
});
