const NOTIFICATION_EMAIL = 'you@example.com';
const POTA_URL = 'https://api.pota.app/location/parks/US-TX';
const STATE_PARK_RE = /\bState Park$/;

function updateStateParks() {
  const sheet = SpreadsheetApp.getActive().getSheets()[0];

  const parks = fetchTexasStateParks_();
  if (parks.length === 0) {
    MailApp.sendEmail(
      NOTIFICATION_EMAIL,
      '[POTA Parks Sync] ABORTED \u2014 zero parks returned',
      'The POTA API returned zero State Parks for US-TX. The sheet was not modified.\n\n' +
        'Sheet: ' + SpreadsheetApp.getActive().getUrl()
    );
    throw new Error('POTA returned zero State Parks; aborting to avoid wiping the sheet.');
  }

  const oldMap = readExistingRefsAndNames_(sheet);
  const newRefs = new Set(parks.map(p => p.reference));

  const added = parks
    .map(p => p.reference)
    .filter(ref => !oldMap.has(ref));
  const removed = [...oldMap.keys()]
    .filter(ref => !newRefs.has(ref))
    .sort();

  writeParks_(sheet, parks);
  emailDiffIfChanged_(parks, oldMap, added, removed);
}

function fetchTexasStateParks_() {
  const response = UrlFetchApp.fetch(POTA_URL, { muteHttpExceptions: true });
  const code = response.getResponseCode();
  if (code < 200 || code >= 300) {
    throw new Error('POTA API returned HTTP ' + code + ': ' +
      response.getContentText().slice(0, 200));
  }
  const all = JSON.parse(response.getContentText());
  return all
    .filter(p => STATE_PARK_RE.test(p.name))
    .map(p => ({
      reference: p.reference,
      name: p.name,
      latitude: p.latitude,
      longitude: p.longitude,
    }))
    .sort((a, b) => a.reference.localeCompare(b.reference));
}

function readExistingRefsAndNames_(sheet) {
  const lastRow = sheet.getLastRow();
  const map = new Map();
  if (lastRow < 2) return map;
  const values = sheet.getRange(2, 1, lastRow - 1, 2).getValues();
  for (const row of values) {
    const ref = String(row[0] || '').trim();
    if (ref) map.set(ref, String(row[1] || '').trim());
  }
  return map;
}

function writeParks_(sheet, parks) {
  const lastRow = sheet.getLastRow();
  if (lastRow >= 2) {
    sheet.getRange(2, 1, lastRow - 1, 4).clearContent();
  }
  if (parks.length > 0) {
    sheet.getRange(2, 1, parks.length, 4).setValues(
      parks.map(p => [p.reference, p.name, p.latitude, p.longitude])
    );
  }
}

function emailDiffIfChanged_(parks, oldMap, added, removed) {
  if (added.length === 0 && removed.length === 0) return;

  const byRef = new Map(parks.map(p => [p.reference, p]));
  const lines = [];

  if (added.length > 0) {
    lines.push('Added (' + added.length + '):');
    for (const ref of added) {
      const p = byRef.get(ref);
      lines.push('  ' + ref + '  ' + (p ? p.name : '(name unknown)'));
    }
    lines.push('');
  }

  if (removed.length > 0) {
    lines.push('Removed (' + removed.length + '):');
    for (const ref of removed) {
      lines.push('  ' + ref + '  ' + (oldMap.get(ref) || '(name unknown)'));
    }
    lines.push('');
  }

  lines.push('Sheet: ' + SpreadsheetApp.getActive().getUrl());
  lines.push('Run at: ' + Utilities.formatDate(
    new Date(), 'America/Chicago', 'yyyy-MM-dd HH:mm z'));

  MailApp.sendEmail(
    NOTIFICATION_EMAIL,
    '[POTA Parks Sync] ' + added.length + ' added, ' + removed.length + ' removed',
    lines.join('\n')
  );
}

function installWeeklyTrigger() {
  ScriptApp.getProjectTriggers()
    .filter(t => t.getHandlerFunction() === 'updateStateParks')
    .forEach(t => ScriptApp.deleteTrigger(t));

  ScriptApp.newTrigger('updateStateParks')
    .timeBased()
    .onWeekDay(ScriptApp.WeekDay.SUNDAY)
    .atHour(2)
    .inTimezone('America/Chicago')
    .create();
}
