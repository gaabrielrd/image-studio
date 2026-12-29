"""Install the exact Frame Qwen LoRAs from local files or the official Civitai API."""
import argparse
import getpass
import hashlib
import json
from pathlib import Path
from tempfile import NamedTemporaryFile

import requests
from safetensors import safe_open

HERE = Path(__file__).resolve().parent
DEST = HERE.parent / 'ComfyUI/models/loras/Qwen 2.1'
CATALOG = json.loads((HERE / 'qwen-loras.json').read_text(encoding='utf-8'))


def verify(path, item):
    if path.stat().st_size != item['bytes']:
        raise ValueError('Unexpected file size')
    with path.open('rb') as stream:
        if hashlib.file_digest(stream, 'sha256').hexdigest() != item['sha256']:
            raise ValueError('SHA-256 mismatch')
    with safe_open(path, framework='numpy') as model:
        if not model.keys():
            raise ValueError('No tensors')


def install(blocks, item, folder):
    target = folder / item['filename']
    with NamedTemporaryFile(dir=folder, suffix='.part', delete=False) as output:
        temp = Path(output.name)
    try:
        with temp.open('wb') as out:
            for block in blocks:
                out.write(block)
                if out.tell() > item['bytes']:
                    raise ValueError('Unexpected file size')
        verify(temp, item)
        if target.exists():
            raise FileExistsError('Existing file kept')
        temp.rename(target)
    finally:
        temp.unlink(missing_ok=True)


def import_local(folder):
    pending = []
    for item in CATALOG:
        name = item['filename']
        target = DEST / name
        local = folder / name
        try:
            if target.is_file():
                verify(target, item)
            elif local.is_file():
                with local.open('rb') as source:
                    install(iter(lambda: source.read(1024 * 1024), b''), item, DEST)
            else:
                pending.append(item)
                continue
            print('Verified:', item['name'])
        except (OSError, ValueError) as exc:
            print(item['name'], exc)
            if not target.exists():
                pending.append(item)
    return pending


def download(item, key):
    url = f"https://civitai.com/api/download/models/{int(item['id'])}?fileId={int(item['fileId'])}"
    # Requests strips Authorization when redirected to a different origin.
    with requests.get(url, headers={'Authorization': 'Bearer ' + key},
                      stream=True, timeout=(15, 90)) as response:
        if response.status_code != 200:
            raise ValueError(f'Civitai returned HTTP {response.status_code}')
        install(response.iter_content(1024 * 1024), item, DEST)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('folder', nargs='?', type=Path, default=Path.home() / 'Downloads')
    parser.add_argument('--local-only', action='store_true', help='Only check installed files and local downloads')
    args = parser.parse_args()
    DEST.mkdir(parents=True, exist_ok=True)
    pending = import_local(args.folder)
    if pending and not args.local_only:
        print('Missing:', ', '.join(item['name'] for item in pending))
        print('Use your Civitai API key for this session only, or press Enter to skip.')
        key = getpass.getpass('Civitai API key (hidden): ').strip()
        if key:
            for item in pending:
                try:
                    print('Downloading', item['name'], flush=True)
                    download(item, key)
                except requests.RequestException:
                    print('Connection failed. Run again to retry.')
                except (ValueError, OSError) as exc:
                    print(exc)
    verified = 0
    for item in CATALOG:
        try:
            verify(DEST / item['filename'], item)
            verified += 1
        except (OSError, ValueError):
            print('Missing or invalid:', item['name'])
    print(f'{verified}/{len(CATALOG)} verified. Frame refreshes the list automatically.')
    return 0 if verified == len(CATALOG) else 1


if __name__ == '__main__':
    raise SystemExit(main())
