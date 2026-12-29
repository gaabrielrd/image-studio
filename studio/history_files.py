"""File ownership checks for deleting Frame-generated images."""
from contextlib import contextmanager
import hashlib
import logging
import re
import uuid

log = logging.getLogger('frame')


def checked_file(path):
    # Refuse traversal through a junction or symlink, including parent folders.
    if path.is_symlink() or path.resolve() != path.absolute():
        raise ValueError('Invalid image path. No files were deleted.')
    if path.exists() and not path.is_file():
        raise ValueError('The image path is not a file.')
    return path


def digest(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').digest()


def owned_files(store, job_id, images):
    if not re.fullmatch(r'[0-9a-f]{32}', job_id):
        raise ValueError('Invalid batch ID.')
    originals = store.comfy_root / 'output' / 'Frame' / job_id
    inputs = store.comfy_root / 'input'
    assets = store.assets()
    paths = set()
    for image in images:
        key = image['id']
        asset = assets.get(key)
        if (not re.fullmatch(r'[0-9a-f]{32}', key) or not asset or
                asset['kind'] != 'output' or asset['filename'] != key + '.png'):
            raise ValueError('Could not verify the image source.')
        master = checked_file(store.asset_path(key))
        paths.update((master, checked_file(master.with_suffix('.jpg'))))
        seed = image.get('seed')
        if type(seed) is int and seed >= 0:
            # Older Frame jobs predate originalFilename. Each seed was submitted once.
            name = image.get('originalFilename', f'seed-{seed}_00001_.png')
            if not re.fullmatch(rf'seed-{seed}_[0-9]{{5,}}_\.png', name):
                raise ValueError('Invalid ComfyUI filename.')
            paths.add(checked_file(originals / name))
        # ComfyUI may have copied this output back as a reference. Never touch
        # independent uploads or files with a similar name but different bytes.
        if master.exists():
            for candidate in inputs.glob(f'frame-{key}*.png'):
                if (re.fullmatch(rf'frame-{key}(?: \([0-9]+\))?\.png', candidate.name)
                        and checked_file(candidate).is_file()
                        and candidate.stat().st_size == master.stat().st_size
                        and digest(candidate) == digest(master)):
                    paths.add(candidate)
    return sorted(p for p in paths if p.exists())


@contextmanager
def staged_removal(paths):
    """Rename in place before committing SQLite, restoring on lock or DB failure."""
    staged = {}
    warnings = []
    try:
        for path in paths:
            temp = path.with_name(f'.frame-delete-{uuid.uuid4().hex}')
            path.rename(temp)
            staged[path] = temp
        yield warnings
    except BaseException:
        for path, temp in reversed(staged.items()):
            temp.rename(path)
        raise
    for temp in staged.values():
        try:
            temp.unlink(missing_ok=True)
        except OSError:
            log.exception('Could not finish deleting %s', temp)
            warnings.append(str(temp))
