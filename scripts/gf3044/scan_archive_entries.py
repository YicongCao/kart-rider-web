#!/usr/bin/env python3
"""List or extract archive members whose paths match a regular expression."""
import argparse
import re
from pathlib import Path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--data', type=Path, required=True)
    parser.add_argument('--pattern', default=r'ad_board|ad_fence|ad_start')
    parser.add_argument('--extract', type=Path)
    parser.add_argument('--skip-prefix', nargs='*', default=[])
    parser.add_argument('--archives', nargs='*', help='restrict to these archive basenames')
    args = parser.parse_args()
    pattern = re.compile(args.pattern, re.I)
    allowed = set(args.archives or ())
    for path in sorted(args.data.iterdir()):
        if not path.is_file() or path.suffix.lower() not in ('.rho', '.rho5'):
            continue
        if allowed and path.name not in allowed:
            continue
        if any(path.name.lower().startswith(prefix.lower()) for prefix in args.skip_prefix):
            continue
        try:
            if path.suffix.lower() == '.rho5':
                import rho5_unpack
                raw = path.read_bytes()
                entries = rho5_unpack.read_table(raw, path.name, 'CN')
                matches = [(entry['path'], entry['decompressedSize'], entry) for entry in entries
                           if pattern.search(entry['path'])]
                reader = lambda entry: rho5_unpack.extract_payload(raw, entry, 'CN')
            else:
                from rho_extract import RhoArchive
                archive = RhoArchive(path)
                matches = [(entry['path'], entry['size'], entry) for entry in archive.entries()
                           if pattern.search(entry['path'])]
                reader = lambda entry: archive.read_entry(entry['index'], entry['key'], entry['size'])
        except Exception as error:
            print(f'! {path.name}: {type(error).__name__}: {error}')
            continue
        print(f'# {path.name}: {len(matches)} match(es)')
        for member, size, entry in matches:
            print(f'{path.name}\t{member}\t{size}')
            if args.extract:
                destination = args.extract / path.stem / Path(member.replace('\\', '/'))
                destination.parent.mkdir(parents=True, exist_ok=True)
                destination.write_bytes(reader(entry))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
