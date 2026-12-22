// The Worker must score these made-up logs as the Apps Script version did, apart
// from the rule changes in CHANGED. The expected values in fixtures/golden.json were produced by running
// that script (see make-golden.mjs), not written by hand.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import { fileErrorsText, invalidQsosText, readLog, scoreSubmission } from '../src/scoring.js';
import { parseUtc } from '../src/settings.js';

const golden = JSON.parse(fs.readFileSync(new URL('./fixtures/golden.json', import.meta.url), 'utf8'));

// Where the Worker follows the rules and the script did not (see the README).
const CHANGED = {
  // Three parks activated is not "more than three", so no 50-point bonus.
  'activator: park and callsign taken from POTA-style file names, three parks, photo and report': (script) => ({
    totalScore: script.totalScore - 50, multiParkBonus: false, totalBonusPoints: script.totalBonusPoints - 50,
  }),
  // US-13588 is credited as a park worked, one more multiplier. Three parks were
  // activated, so that bonus goes; the one for a station worked in three parks stays.
  'known quirks of the Apps Script version, kept as they are': (script) => ({
    totalScore: script.totalScore + script.qsoPoints - 50, totalBonusPoints: script.totalBonusPoints - 50,
    parksWorked: 'US-13588', parksWorkedMultiplier: 1,
  }),
};

test('every changed case is one of the golden cases', () => {
  const names = golden.cases.map((testCase) => testCase.name);
  assert.deepEqual(Object.keys(CHANGED).filter((name) => !names.includes(name)), []);
});

for (const testCase of golden.cases) {
  test(testCase.name, () => {
    // Logs are stored as JSON between upload and scoring, so round-trip them here too.
    const logs = testCase.files.map((file) => JSON.parse(JSON.stringify(readLog(file.name, file.text))));
    const score = scoreSubmission({
      logs,
      callsign: testCase.form.callsign,
      operatorClass: testCase.form.operatorClass,
      powerClass: testCase.form.powerClass,
      parks: new Set(golden.parks),
      contestStart: parseUtc(golden.contestStart),
      contestEnd: parseUtc(golden.contestEnd),
      hostCallsign: 'K5LRK',
      hasPhoto: testCase.photos > 0,
      activationReport: testCase.form.activationReport,
    });

    assert.deepEqual({
      totalScore: score.totalScore,
      cwQsos: score.cwQsos,
      phoneQsos: score.phoneQsos,
      digitalQsos: score.digitalQsos,
      totalValidQsos: score.totalValidQsos,
      qsoPoints: score.qsoPoints,
      parksActivated: score.parksActivatedList.join('\n'),
      parksWorked: score.parksWorkedList.join('\n'),
      powerMultiplier: score.powerMultiplier,
      parksWorkedMultiplier: score.parksWorkedMultiplier,
      parksActivatedMultiplier: score.parksActivatedMultiplier,
      k5lrkBonus: score.k5lrkBonus,
      multiParkBonus: score.activatorMultiParkBonus || score.hunterMultiParkBonus,
      photoReportBonus: score.photoReportBonus,
      totalBonusPoints: score.totalBonusPoints,
      invalidQsos: invalidQsosText(score.invalidQsos),
      fileErrors: fileErrorsText(score.fileErrors),
    }, { ...testCase.expected, ...CHANGED[testCase.name]?.(testCase.expected) });
  });
}
