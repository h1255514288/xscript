#!/usr/bin/env python3
"""Strictly audit candidate native Android wheels before using them in a build.

Pass the exact .whl files to audit, not a workspace or an index. The report records
byte counts and SHA-256 for reproducibility; alignment alone is not runtime proof.
"""
from __future__ import annotations

import argparse
from hashlib import sha256
import json
import re
from pathlib import Path
import sys
import zipfile
import zlib

from check_16kb import ABIS, PAGE_SIZE, elf_info, is_so


def audit(wheel: Path) -> dict:
    platform = wheel.stem.rsplit('-', 1)[-1]
    abi = next((abi for abi in ABIS.values()
                if re.fullmatch(r'android_\d+_' + abi.replace('-', '_'), platform)), None)
    libraries = []
    errors = []
    report = {'file': wheel.name, 'abi': abi, 'libraries': libraries, 'errors': errors}
    if wheel.suffix != '.whl' or abi is None:
        errors.append('Expected a single-ABI Android wheel')
        return report
    try:
        with wheel.open('rb') as source:
            digest = sha256()
            for chunk in iter(lambda: source.read(1024 * 1024), b''):
                digest.update(chunk)
            report.update(size_bytes=source.tell(), sha256=digest.hexdigest())
            with zipfile.ZipFile(source) as archive:
                for entry in archive.infolist():
                    if not entry.is_dir() and is_so(entry.filename):
                        try:
                            info = elf_info(archive.read(entry))
                        except ValueError as exc:
                            errors.append(f'{entry.filename}: {exc}')
                            continue
                        libraries.append({'path': entry.filename, **info})
                        if info['abi'] != abi:
                            errors.append(f'{entry.filename}: ELF ABI {info["abi"]} does not match tag {abi}')
    except (OSError, RuntimeError, zipfile.BadZipFile, zlib.error) as exc:
        errors.append(str(exc))
    if not libraries:
        errors.append('No native libraries detected')
    return report


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('wheel', nargs='+', type=Path)
    parser.add_argument('--json', type=Path, dest='output')
    args = parser.parse_args(argv)
    if args.output and any(args.output.resolve() == wheel.resolve() for wheel in args.wheel):
        parser.error('the JSON report must not overwrite a wheel')
    reports = [audit(wheel) for wheel in args.wheel]
    for report in reports:
        below = [library['path'] for library in report['libraries'] if library['alignment'] < PAGE_SIZE]
        report['below_16kb'] = below
        status = 'INCOMPLETE' if report['errors'] else 'FAIL' if below else 'PASS'
        print(f'{status}: {report["file"]} ({report["abi"]}): {len(below)} of {len(report["libraries"])} libraries below 16 KB')
        for error in report['errors']:
            print('  ' + error, file=sys.stderr)
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(json.dumps({'schema_version': 1, 'wheels': reports}, indent=2) + '\n', encoding='utf-8')
    return 2 if any(report['errors'] for report in reports) else int(any(report['below_16kb'] for report in reports))


if __name__ == '__main__':
    raise SystemExit(main())
