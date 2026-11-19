#!/usr/bin/env python3
"""Strictly audit candidate native Android wheels before using them in a build.

Pass the exact .whl files to audit, not a workspace or an index. The report records
byte counts and SHA-256 for reproducibility. Optionally compare coverage of known
unaligned libraries in a dual-ABI APK report. Alignment alone is not runtime proof.
"""
from __future__ import annotations

import argparse
from collections import defaultdict
from hashlib import sha256
import json
import re
from pathlib import Path
import sys
import zipfile
import zlib

from check_16kb import ABIS, PAGE_SIZE, elf_info, is_so


RELEASE_ABIS = ('arm64-v8a', 'x86_64')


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


def baseline_coverage(baseline: dict, wheels: list[dict]) -> dict:
    """Match APK gaps by ABI and exact wheel member, not by basename or version."""
    if (type(baseline['schema_version']) is not int or baseline['schema_version'] != 1
            or baseline['status'] not in ('native', 'compat', 'unsupported')
            or baseline['manifest']['status'] != 'passed' or baseline['incomplete_reasons'] != []):
        raise ValueError('expected a complete check_16kb.py schema 1 report')
    if baseline['zip_alignment']['status'] != 'passed':
        raise ValueError('baseline APK ZIP alignment must pass')
    if not set(RELEASE_ABIS).issubset(baseline['apk_lib_abis']):
        raise ValueError('baseline APK must contain arm64-v8a and x86_64')
    digest = baseline['apk']['sha256']
    if not re.fullmatch(r'[0-9a-f]{64}', digest):
        raise ValueError('invalid APK SHA-256')

    candidates = defaultdict(list)
    for wheel in wheels:
        if not wheel['errors']:
            for lib in wheel['libraries']:
                candidates[wheel['abi'], lib['path']].append({'wheel': wheel['file'], 'alignment': lib['alignment']})

    gaps = []
    seen = set()
    apk_abis = set()
    for lib in baseline['libraries']:
        path, abi, alignment = lib['path'], lib['abi'], lib['alignment']
        if (not isinstance(path, str) or not path or path in seen or abi not in ABIS.values()
                or type(alignment) is not int or alignment < 0):
            raise ValueError('invalid or duplicate baseline library entry')
        underaligned = alignment < PAGE_SIZE
        if lib['status'] != ('below_16kb' if underaligned else 'native'):
            raise ValueError('baseline library status disagrees with alignment')
        seen.add(path)
        if lib['source'] == 'apk' and lib['packaged_abi'] == abi and path.startswith(f'lib/{abi}/'):
            apk_abis.add(abi)
        if not underaligned:
            continue

        archive = lib['archive']
        managed = (lib['source'] == 'chaquopy' and archive in (
            'assets/chaquopy/requirements-common.imy', f'assets/chaquopy/requirements-{abi}.imy')
            and path.startswith(f'{archive}!/'))
        matches = candidates.get((abi, path.split('!/', 1)[1]), []) if managed else []
        if not managed:
            status = 'not-wheel-managed'
        elif not matches:
            status = 'missing'
        elif len(matches) > 1:
            status = 'ambiguous'
        else:
            status = 'covered' if matches[0]['alignment'] >= PAGE_SIZE else 'still-unaligned'
        gaps.append({'apk_path': path, 'abi': abi, 'status': status, 'candidates': matches})

    if (not set(RELEASE_ABIS).issubset(apk_abis)
            or sorted(gap['apk_path'] for gap in gaps) != sorted(baseline['below_16kb_libraries'])):
        raise ValueError('baseline APK ABI or alignment inventory is inconsistent')
    return {'apk_sha256': digest, 'passed': all(gap['status'] == 'covered' for gap in gaps), 'gaps': gaps}


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('wheel', nargs='+', type=Path)
    parser.add_argument('--baseline-apk-report', type=Path, help='check candidate coverage of gaps in a dual-ABI APK')
    parser.add_argument('--json', type=Path, dest='output')
    args = parser.parse_args(argv)
    inputs = args.wheel + ([args.baseline_apk_report] if args.baseline_apk_report else [])
    if args.output and any(args.output.resolve() == path.resolve() for path in inputs):
        parser.error('the JSON report must not overwrite an input')
    reports = [audit(wheel) for wheel in args.wheel]
    for report in reports:
        below = [library['path'] for library in report['libraries'] if library['alignment'] < PAGE_SIZE]
        report['below_16kb'] = below
        status = 'INCOMPLETE' if report['errors'] else 'FAIL' if below else 'PASS'
        print(f'{status}: {report["file"]} ({report["abi"]}): {len(below)} of {len(report["libraries"])} libraries below 16 KB')
        for error in report['errors']:
            print('  ' + error, file=sys.stderr)
    evidence = {'schema_version': 1, 'wheels': reports}
    incomplete = any(report['errors'] for report in reports)
    failed = any(report['below_16kb'] for report in reports)
    if args.baseline_apk_report:
        try:
            baseline = json.loads(args.baseline_apk_report.read_text(encoding='utf-8'))
            coverage = baseline_coverage(baseline, reports)
        except (OSError, ValueError, TypeError, KeyError) as exc:
            coverage = {'passed': False, 'error': str(exc)}
            incomplete = True
            print(f'INCOMPLETE: baseline APK report: {exc}', file=sys.stderr)
        else:
            failed |= not coverage['passed']
            for gap in coverage['gaps']:
                print(f'{gap["status"]}: {gap["abi"]} {gap["apk_path"]}')
            count = sum(gap['status'] == 'covered' for gap in coverage['gaps'])
            print(f'Baseline coverage: {count}/{len(coverage["gaps"])} gaps have aligned candidates; rebuild and test the APK.')
        evidence['baseline_coverage'] = coverage
    if args.output:
        try:
            args.output.parent.mkdir(parents=True, exist_ok=True)
            args.output.write_text(json.dumps(evidence, indent=2) + '\n', encoding='utf-8')
        except OSError as exc:
            print(f'Cannot write JSON report: {exc}', file=sys.stderr)
            return 2
    return 2 if incomplete else int(failed)


if __name__ == '__main__':
    raise SystemExit(main())
