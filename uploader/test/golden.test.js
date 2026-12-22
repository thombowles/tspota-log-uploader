// The Worker must score these made-up logs exactly as the Apps Script version
// did. The expected values in fixtures/golden.json were produced by running
// that script (see make-golden.mjs), not written by hand.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import { fileErrorsText, invalidQsosText, readLog, scoreSubmission } from '../src/scoring.js';
import { parseUtc } from '../src/settings.js';

const golden = JSON.parse(fs.readFileSync(new URL('./fixtures/golden.json', import.meta.url), 'utf8'));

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
    }, testCase.expected);
  });
}
