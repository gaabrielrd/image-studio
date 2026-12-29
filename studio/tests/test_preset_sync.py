import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from server import Store
from preset_sync import MANIFEST, PresetSync, parse_presets

def preset(key='fox', **values):
    return {'id':key,'name':'Fox','category':'Characters','pony':'one fox','qwen':'One fox.',**values}

class PresetReload(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory(dir=Path(__file__).resolve().parents[1])
        self.store=Store(self.temp.name)
        self.file=Path(self.temp.name)/'presets.json'
        self.sync=PresetSync(self.store,self.file)
    def tearDown(self):
        self.store.db.close();self.temp.cleanup()
    def write(self, value):
        self.file.write_text(json.dumps(value),encoding='utf-8')
        self.sync.refresh()
        self.assertIsNone(self.sync.error)
    def test_natural_language_presets_keep_manual_edits_across_model_change(self):
        legacy = preset()
        legacy['flux'] = legacy.pop('qwen')
        self.store.put('settings', {'id':MANIFEST,'entries':{'fox':legacy}})
        self.store.put('preset', {**legacy, 'flux':'Manually revised fox.'})
        self.store.put('preset', {**legacy, 'id':'manual'})
        self.write([preset()])
        saved = {p['id']:p for p in self.store.get('preset')}
        self.assertEqual(saved['fox']['qwen'], 'Manually revised fox.')
        self.assertEqual(saved['manual']['qwen'], 'One fox.')
        self.assertNotIn('flux', saved['fox'])
        self.assertEqual(parse_presets(json.dumps(legacy))[0]['qwen'], 'One fox.')

    def test_single_object_and_multiple_pasted_objects(self):
        self.assertEqual(parse_presets(json.dumps(preset()))[0]['id'],'fox')
        pasted=json.dumps(preset())+',\n'+json.dumps(preset('owl'))
        self.assertEqual(len(parse_presets(pasted)),2)
    def test_additions_and_edits_load_into_same_store(self):
        self.write([preset()]);self.write([preset(name='Moon fox'),preset('owl')])
        self.assertEqual(len(self.store.get('preset')),2)
        self.assertEqual(self.store.one('fox')['name'],'Moon fox')
    def test_unrelated_ui_presets_and_field_edits_survive(self):
        self.write([preset()])
        self.store.put('preset',preset('manual',name='Created in UI'))
        self.store.put('preset',preset(name='UI name',pony='UI tags',archived=True))
        self.write([preset(qwen='Updated code wording.'),preset('owl')])
        result=self.store.one('fox')
        self.assertEqual(result['name'],'UI name');self.assertEqual(result['pony'],'UI tags')
        self.assertTrue(result['archived']);self.assertEqual(result['qwen'],'Updated code wording.')
        self.assertIsNotNone(self.store.one('manual'))
    def test_unchanged_file_does_not_revert_ui_edits_even_after_restart(self):
        self.write(preset())
        self.store.put('preset',preset(name='UI name'))
        PresetSync(self.store,self.file).refresh()
        self.assertEqual(self.store.one('fox')['name'],'UI name')
    def test_invalid_partial_save_preserves_entire_last_good_library(self):
        self.write(preset())
        self.file.write_text(json.dumps(preset(name='Uncommitted'))+', {broken',encoding='utf-8')
        self.sync.refresh()
        self.assertIsNotNone(self.sync.error)
        self.assertEqual(self.store.one('fox')['name'],'Fox')
        self.write(preset(name='Recovered'))
        self.assertEqual(self.store.one('fox')['name'],'Recovered')
    def test_invalid_second_preset_does_not_partially_apply_first(self):
        self.write(preset())
        self.file.write_text(json.dumps([preset(name='Uncommitted'),preset('owl',category='Invalid')]),encoding='utf-8')
        self.sync.refresh()
        self.assertIsNotNone(self.sync.error);self.assertEqual(self.store.one('fox')['name'],'Fox')
    def test_removing_file_entry_does_not_delete_saved_preset(self):
        self.write([preset(),preset('owl')]);self.write([])
        self.assertEqual(len(self.store.get('preset')),2)
    def test_empty_file_and_duplicate_ids_are_rejected(self):
        for content in ['',json.dumps([preset(),preset()])]:
            with self.assertRaises(ValueError):parse_presets(content)

if __name__=='__main__':unittest.main()
