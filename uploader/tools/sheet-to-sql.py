#!/usr/bin/env python3
"""Turns the "TSPOTA Log Submissions" spreadsheet into SQL for the submissions table.

    python3 tools/sheet-to-sql.py sheet.xlsx > past-years.sql

Needs openpyxl. The input is the spreadsheet downloaded as .xlsx, and both it and
the output hold entrants' email addresses: keep them out of the repository.

Years come from the Archive tab, except the year in the Logs tab, which is taken
from there because it also has the entries that scored nothing. Running the SQL
again replaces what was imported before and touches nothing uploaded here.
"""
import re
import sys
import uuid
from datetime import timedelta

import openpyxl

INTEGERS = {
    'total_score': 'Total Score', 'cw_qsos': 'CW QSOs', 'phone_qsos': 'Phone QSOs', 'digital_qsos': 'Digital QSOs',
    'total_valid_qsos': 'Total Valid QSOs', 'qso_points': 'QSO Points', 'power_multiplier': 'Power Multiplier',
    'parks_worked_multiplier': 'Parks Worked Multiplier', 'parks_activated_multiplier': 'Parks Activated Multiplier',
    'k5lrk_bonus': 'K5LRK Bonus', 'multi_park_bonus': 'Multiple Parks Bonus', 'photo_report_bonus': 'Photo/Report Bonus',
    'total_bonus_points': 'Total Bonus Points',
}
TEXTS = {
    'email': 'Email', 'club_callsign': 'Club Callsign', 'operator_class': 'Operator Class', 'power_class': 'Power Class',
    'parks_activated': 'Parks Activated', 'parks_worked': 'Parks Worked', 'invalid_qsos': 'Invalid QSOs',
    'file_errors': 'File Errors', 'drive_files': 'File URLs', 'activation_report': 'Activation Report',
}


def rows(sheet):
    lines = sheet.iter_rows(values_only=True)
    header = [str(name).strip() if name else '' for name in next(lines)]
    return [dict(zip(header, line)) for line in lines if line[1]]


def submitted_at(row):
    """UTC. The script put it in the file names; the sheet's own column is in the sheet's time zone."""
    match = re.search(r'_log_(\d{4}-\d\d-\d\d)@(\d\d:\d\d:\d\d)Z', row['File URLs'] or '')
    if match:
        return f'{match[1]}T{match[2]}.000Z'
    if row.get('Log Submission Time'):
        raise SystemExit(f"{row['Callsign']}: no UTC time in its file names")
    return ''  # 2023 and 2024: not recorded


def quote(value):
    if isinstance(value, int):
        return str(value)
    return "'" + value.replace("'", "''") + "'"


def main(path):
    book = openpyxl.load_workbook(path, data_only=True, read_only=False)
    logs = rows(book['Logs'])
    log_years = {row['Log Submission Time'].year for row in logs}
    if len(log_years) != 1:
        raise SystemExit(f'The Logs tab should hold one year, not {sorted(log_years)}')
    [log_year] = log_years
    entries = [(int(row['Contest year']), row) for row in rows(book['Archive']) if int(row['Contest year']) != log_year]
    entries += [(log_year, row) for row in logs]

    print('DELETE FROM submissions WHERE imported = 1;')
    for year, row in entries:
        callsign = row['Callsign'].strip().upper()
        invalid = row['Invalid QSOs'] or ''
        record = {
            'id': str(uuid.uuid5(uuid.NAMESPACE_URL, f'tspota-sheet/{year}/{callsign}')),
            'submitted_at': submitted_at(row), 'contest_year': year, 'callsign': callsign, 'imported': 1,
            'invalid_qso_count': len(invalid.split('\n\n')) if invalid else 0,
        }
        record |= {name: int(row[title] or 0) for name, title in INTEGERS.items()}
        record |= {name: str(row[title] or '').replace('\r', '') for name, title in TEXTS.items()}
        print(f"INSERT INTO submissions ({', '.join(record)}) VALUES ({', '.join(map(quote, record.values()))});")
    print(f'{len(entries)} entries', file=sys.stderr)


if __name__ == '__main__':
    main(sys.argv[1])
