"""Reload code-defined presets without replacing unrelated library edits."""
import json
from pathlib import Path

from workflows import ROOT, text

CATEGORIES = ('Characters', 'Clothing', 'Poses', 'Animations', 'Scenery', 'Lighting', 'Styles')
MANIFEST = '__code_presets_manifest__'

def parse_presets(content):
    """Accept an array, one object, or pasted JSON objects (comma/newline separated)."""
    if not content.strip():
        raise ValueError('Preset file is empty; use [] for an empty list.')
    try:
        values = json.loads(content)
    except json.JSONDecodeError:
        decoder = json.JSONDecoder()
        values, offset = [], 0
        while offset < len(content):
            while offset < len(content) and content[offset].isspace():
                offset += 1
            if offset == len(content):
                break
            value, offset = decoder.raw_decode(content, offset)
            if not isinstance(value, dict):
                raise ValueError('Use JSON preset objects or a JSON array.')
            values.append(value)
            while offset < len(content) and content[offset].isspace():
                offset += 1
            if offset < len(content) and content[offset] == ',':
                offset += 1
    if isinstance(values, dict):
        values = [values]
    if not isinstance(values, list) or len(values) > 1000:
        raise ValueError('Use a JSON array with at most 1000 presets.')
    seen = set()
    validated = []
    for value in values:
        if not isinstance(value, dict):
            raise ValueError('Each preset must be a JSON object.')
        preset = {
            'id': text(value.get('id'), 'Preset id', 100, True),
            'name': text(value.get('name'), 'Preset name', 100, True),
            'category': value.get('category'),
            'pony': text(value.get('pony', ''), 'Pony wording', 4000),
            'qwen': text(value.get('qwen', value.get('flux', '')), 'Qwen wording', 4000),
        }
        if preset['id'] in seen or preset['id'] in (MANIFEST, 'draft', 'favorites', 'library-initialized'):
            raise ValueError('Preset ids must be unique and cannot use reserved settings ids.')
        seen.add(preset['id'])
        if preset['category'] not in CATEGORIES:
            raise ValueError(f"Invalid category for preset {preset['id']}.")
        if 'source' in value:
            preset['source'] = text(value['source'], 'Thumbnail source', 1000)
        if 'imageId' in value:
            preset['imageId'] = value['imageId']
            if preset['imageId'] is not None and not isinstance(preset['imageId'], str):
                raise ValueError('imageId must be an existing image id or null.')
        if 'archived' in value:
            if type(value['archived']) is not bool:
                raise ValueError('archived must be true or false.')
            preset['archived'] = value['archived']
        validated.append(preset)
    return validated

class PresetSync:
    def __init__(self, store, path):
        self.store, self.path = store, Path(path)
        self.signature = None
        self.error = None

    def refresh(self):
        try:
            stat = self.path.stat()
            signature = (stat.st_mtime_ns, stat.st_size)
            if signature == self.signature:
                return
            self.signature = signature
            if stat.st_size > 2 * 1024 * 1024:
                raise ValueError('Preset file must be smaller than 2 MB.')
            entries = parse_presets(self.path.read_text(encoding='utf-8-sig'))
            manifest = self.store.one(MANIFEST) or {'entries': {}, 'thumbnails': {}}
            previous = manifest.get('entries', {})
            thumbnails = dict(manifest.get('thumbnails', {}))
            assets = self.store.assets()
            # Validate everything before modifying any library documents.
            for entry in entries:
                existing = self.store.db.execute('SELECT kind FROM documents WHERE id=?', (entry['id'],)).fetchone()
                if existing and existing[0] != 'preset':
                    raise ValueError(f"Preset id {entry['id']} belongs to another record.")
                if entry.get('imageId') and entry['imageId'] not in assets:
                    raise ValueError(f"Unknown imageId for {entry['id']}.")
            updates = []
            for entry in entries:
                old_code = previous.get(entry['id'], {})
                saved = self.store.one(entry['id'])
                # Preserve library edits when migrating the natural-language preset field.
                if 'flux' in old_code and 'qwen' not in old_code:
                    old_code = {**old_code, 'qwen': old_code['flux']}
                if old_code == entry and saved:
                    continue
                merged = dict(saved or {})
                if 'flux' in merged:
                    merged.setdefault('qwen', merged.pop('flux'))
                for key, value in entry.items():
                    if key != 'source' and (not saved or key not in old_code or old_code[key] != value):
                        merged[key] = value
                if 'source' in entry and (not saved or old_code.get('source') != entry['source']):
                    source = ROOT / entry['source']
                    if entry['source'] and source.is_file():
                        source = source.resolve()
                        stamp = f'{source}:{source.stat().st_mtime_ns}'
                        asset_id = thumbnails.get(stamp)
                        if asset_id not in self.store.assets():
                            asset_id = self.store.add_image(source.read_bytes(), source.stem, 'sample')['id']
                            thumbnails[stamp] = asset_id
                        merged['imageId'] = asset_id
                    elif not entry['source']:
                        merged['imageId'] = None
                    # Missing optional thumbnail sources do not discard text presets.
                updates.append(('preset', merged))
            # Keep removed entries as library presets; file removal is never deletion.
            document = {'id': MANIFEST, 'entries': {p['id']: p for p in entries}, 'thumbnails': thumbnails}
            self.store.put_many([*updates, ('settings', document)])
            self.error = None
        except (OSError, ValueError, TypeError) as exc:
            self.error = f'seed-presets.json: {exc}. The last valid presets are still available.'
