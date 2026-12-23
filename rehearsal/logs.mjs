// Made-up logs. The callsigns start with Q, which is never given out, and the
// same seed always gives the same log.

export const START = Date.UTC(2027, 3, 17);
const CONTEST_MINUTES = 47 * 60;
const BANDS = [['20M', '14.250', '14.040'], ['40M', '7.200', '7.040'], ['80M', '3.850', '3.540'], ['15M', '21.300', '21.040'], ['10M', '28.400', '28.040']];
const MODES = ['SSB', 'SSB', 'SSB', 'CW', 'FT8'];

function random(seed) {
  let state = seed;
  return (below) => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return Math.floor((state / 2147483648) * below);
  };
}

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const workedCall = (n) => `Q${LETTERS[n % 26]}${n % 10}${LETTERS[Math.floor(n / 26) % 26]}${LETTERS[Math.floor(n / 676) % 26]}`;
const field = (name, value) => `<${name}:${String(value).length}>${value} `;

// What loggers such as Ham Radio Deluxe add to every contact.
const EXTRA = [
  ['RST_SENT', '59'], ['RST_RCVD', '59'], ['NAME', 'Made Up'], ['QTH', 'Somewhere'], ['STATE', 'TX'], ['CNTY', 'TX,Travis'], ['COUNTRY', 'United States'],
  ['DXCC', '291'], ['CQZ', '4'], ['ITUZ', '7'], ['CONT', 'NA'], ['GRIDSQUARE', 'EM10'], ['LAT', 'N030 16.000'], ['LON', 'W097 44.000'], ['TX_PWR', '100'],
  ['MY_GRIDSQUARE', 'EM10'], ['MY_CITY', 'Somewhere'], ['MY_STATE', 'TX'], ['MY_COUNTRY', 'United States'], ['MY_RIG', 'A made-up radio'],
  ['MY_ANTENNA', 'A made-up antenna'], ['MY_LAT', 'N030 16.000'], ['MY_LON', 'W097 44.000'], ['QSL_SENT', 'N'], ['QSL_RCVD', 'N'], ['LOTW_QSL_SENT', 'N'],
  ['LOTW_QSL_RCVD', 'N'], ['EQSL_QSL_SENT', 'N'], ['EQSL_QSL_RCVD', 'N'], ['SFI', '150'], ['A_INDEX', '8'], ['K_INDEX', '2'], ['DISTANCE', '412'], ['ANT_AZ', '45'],
  ['APP_LOGGER_ID', '0123456789abcdef'], ['CLUBLOG_QSO_UPLOAD_STATUS', 'N'], ['QRZCOM_QSO_UPLOAD_STATUS', 'N'], ['HRDLOG_QSO_UPLOAD_STATUS', 'N'],
].map(([name, value]) => field(name, value)).join('');

/**
 * @param {object} options
 * @param {string} options.callsign   whose log it is
 * @param {number} options.qsos
 * @param {string[]} options.parks    to pick worked parks from
 * @param {string} [options.myPark]   the park activated; without it, a hunter's log
 * @param {boolean} [options.rich]    about 900 bytes a contact instead of about 175
 * @param {number} [options.seed]
 */
export function makeLog({ callsign, qsos, parks, myPark, rich = false, seed = 1 }) {
  const next = random(seed);
  const records = [];
  for (let i = 0; i < qsos; i++) {
    const [band, phone, cw] = BANDS[next(BANDS.length)];
    const mode = MODES[next(MODES.length)];
    const time = new Date(START + Math.floor((i / qsos) * CONTEST_MINUTES) * 60_000).toISOString().replace(/\D/g, '');
    const workedPark = !myPark || next(5) === 0 ? parks[next(parks.length)] : '';
    records.push([
      field('CALL', next(200) === 0 ? 'K5LRK' : workedCall(next(17576))),
      field('QSO_DATE', time.slice(0, 8)), field('TIME_ON', time.slice(8, 14)),
      field('BAND', band), field('FREQ', mode === 'CW' ? cw : phone), field('MODE', mode),
      rich ? EXTRA : '',
      field('STATION_CALLSIGN', callsign), field('OPERATOR', callsign),
      myPark ? field('MY_SIG', 'POTA') + field('MY_SIG_INFO', myPark) : '',
      workedPark ? field('SIG', 'POTA') + field('SIG_INFO', workedPark) : '',
      '<EOR>\n',
    ].join(''));
  }
  return `Made-up log for the TSPOTA rehearsal\n<ADIF_VER:5>3.1.4 <PROGRAMID:9>REHEARSAL <EOH>\n${records.join('')}`;
}

// The longest such log that still fits in `bytes`.
export function logOfSize(bytes, options) {
  const sample = makeLog({ ...options, qsos: 200 }).length / 200;
  let qsos = Math.floor(bytes / sample);
  let log = makeLog({ ...options, qsos });
  while (log.length > bytes) {
    qsos -= Math.ceil((log.length - bytes) / sample) + 1;
    log = makeLog({ ...options, qsos });
  }
  return log;
}

// Passes for a JPEG as far as the uploader looks: base64 that starts like one.
export function makePhoto(length, seed = 1) {
  const next = random(seed);
  const piece = Array.from({ length: 1024 }, () => 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'[next(64)]).join('');
  return `/9j/${piece.repeat(Math.ceil(length / 1024))}`.slice(0, length - (length % 4));
}
