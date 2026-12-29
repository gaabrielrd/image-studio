import copy
import io
import json
import sys
import tempfile
import unittest
from pathlib import Path
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from workflows import validate_snapshot, image_graph, prompt_graph
from server import Store

def config(**patch):
    return {'model':'pony','prompt':'One fox in a library','qty':2,'seed':42,'width':512,'height':512,'steps':4,**patch}

class Workflows(unittest.TestCase):
    def test_retired_weights_cannot_be_queued(self):
        for patch in [{'model':'flux'}, {'model':'sprite'}, {'pixelLora':'pixel-pony'},
                      {'model':'qwen', 'pixelLora':'pixel-flux'}, {'pixelLora':'../file'}]:
            with self.assertRaises(ValueError):
                validate_snapshot(config(**patch), {})
        for model in ('flux', 'sprite'):
            with self.assertRaises(ValueError):
                prompt_graph(config(model=model))

    def test_qwen_default_sampler_and_conditioning(self):
        s = validate_snapshot({'model':'qwen', 'prompt':'A blue vase.', 'negative':'letters',
                               'width':1216, 'height':832}, {})
        g = image_graph(s, 123, {}, 'test')
        sampler = g['6']['inputs']
        self.assertEqual((sampler['steps'], sampler['cfg'], sampler['seed']), (35, 5, 123))
        self.assertEqual((sampler['sampler_name'], sampler['scheduler']), ('er_sde','simple'))
        self.assertEqual(g['3']['class_type'], 'TextEncodeQwenImage21')
        self.assertEqual(g['3']['inputs']['negative_prompt'], 'letters')
        self.assertEqual(sampler['negative'], ['3',1])
        self.assertEqual(g['10']['inputs']['width'], 1216)
        self.assertEqual(g['5']['inputs']['height'], 832)
        self.assertEqual(g['7']['inputs']['vae'], ['9',0])
        self.assertEqual(g['8']['inputs']['filename_prefix'], 'test')
        self.assertNotIn('CheckpointLoaderSimple', [node['class_type'] for node in g.values()])

    def test_lora_validation_and_disabled_nodes(self):
        valid = {'id': '3400689', 'strength': .75}
        for value in (None, 'bad', [None], [valid, valid], [{'id': '../bad', 'strength': .2}],
                      [{'id': '3400689'}], *[[dict(valid, strength=x)] for x in
                      (True, '1', -1, 2.01, float('nan'), float('inf'))]):
            with self.assertRaises(ValueError):
                validate_snapshot(config(model='qwen', loras=value), {})
        with self.assertRaises(ValueError):
            validate_snapshot(config(model='pony', loras=[valid]), {})
        s = validate_snapshot(config(model='qwen', loras=[dict(valid, strength=0)]), {})
        graph = image_graph(s, 42, {}, 'test')
        self.assertNotIn('100', graph)
        self.assertEqual(graph['4']['inputs']['model'], ['1', 0])

    def test_qwen_prompt_assistant(self):
        g = prompt_graph(config(model='qwen'))
        self.assertIn('Qwen Image 2.1', g['3']['inputs']['system_prompt'])
        self.assertNotIn('score_9', g['3']['inputs']['system_prompt'])

    def test_preset_and_prompt_are_frozen(self):
        original=config(presetIds=['fox'],references=[{'assetId':'a','mode':'style','strength':.5}])
        snap=validate_snapshot(original,{'a':{}})
        original['presetIds'].append('other');original['references'][0]['strength']=.9
        self.assertEqual(snap['presetIds'],['fox']);self.assertEqual(snap['references'][0]['strength'],.5)

    def test_batch_is_always_single_latent_with_distinct_seed(self):
        s=validate_snapshot(config(qty=6),{})
        for seed in range(42,48):
            g=image_graph(s,seed,{},'test')
            self.assertEqual(g['5']['inputs']['batch_size'],1)
            self.assertEqual(g['6']['inputs']['seed'],seed)

    def test_pony_adapters_chain_independent_images(self):
        refs=[{'assetId':str(i),'mode':mode,'strength':.5} for i,mode in enumerate(['appearance','style','composition'])]
        g=image_graph(validate_snapshot(config(references=refs),{'0':{},'1':{},'2':{}}),42,{'0':'a.png','1':'b.png','2':'c.png'},'test')
        self.assertEqual(g['6']['inputs']['model'],['29',0])
        self.assertEqual(g['25']['inputs']['weight_type'],'style transfer')
        self.assertEqual(g['29']['inputs']['model'],['25',0])

    def test_reference_retention_and_native_qwen_conditioning(self):
        for model in ('qwen', 'pony'):
            s = validate_snapshot(config(model=model, references=[{'assetId':'a','mode':'img2img','strength':.7}]), {'a':{}})
            g = image_graph(s,42,{'a':'reference.png'},'test')
            self.assertEqual(g['22']['inputs']['vae'], ['9',0])
            self.assertEqual(g['6']['inputs']['denoise'], .3)
            if model == 'qwen':
                self.assertEqual(g['3']['inputs']['images.image_1'], ['21',0])
                self.assertEqual(g['3']['inputs']['vae'], ['9',0])

    def test_unsupported_reference_combinations_are_rejected(self):
        for model,refs in [('qwen',[{'assetId':'a','mode':'style','strength':.5}]),('pony',[{'assetId':'a','mode':'style','strength':.5},{'assetId':'a','mode':'img2img','strength':.5}])]:
            with self.assertRaises(ValueError):validate_snapshot(config(model=model,references=refs),{'a':{}})

    def test_malformed_generation_is_rejected(self):
        for patch in ({'qty':3},{'seed':-1},{'width':999},{'steps':0},{'prompt':''},{'cfg':float('nan')},{'references':[{'mode':'style','assetId':'missing'}]}):
            with self.assertRaises(ValueError):validate_snapshot(config(**patch),{})

    def test_prompt_model_uses_managed_cuda_and_preserves_underscores(self):
        g=prompt_graph({'model':'pony','prompt':'one fox','changes':'Use moonlight'})
        self.assertFalse(g['3']['inputs']['release_after_generation'])
        self.assertTrue(g['3']['inputs']['system_prompt'])
        for model in ('qwen', 'pony'):
            server = prompt_graph(config(model=model))['1']['inputs']
            self.assertEqual(server['model'], 'Muse-Glimmer-1.5-30B-Uncensored-IQ2_XS.gguf')
            self.assertEqual(server['host'], '127.0.0.1')
            self.assertEqual(server['gpu_layers'], 'all')
            self.assertTrue(server['unload_comfy_models_before_start'])
            self.assertEqual(server['fit_mode'], 'off')
            self.assertEqual(Path(server['binary_path']).parent.name, 'runtime-cuda')
            self.assertIn('--reasoning-effort low',server['extra_args'])
        self.assertFalse(g['4']['inputs']['plaintext'])
        self.assertIn('Requested changes:',g['2']['inputs']['value'])
        self.assertEqual(set(g),{'1','2','3','4'})

class Persistence(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory(dir=Path(__file__).resolve().parents[1])
        self.store=Store(self.temp.name)
    def tearDown(self):
        self.store.db.close();self.temp.cleanup()
    def test_stop_request_survives_later_progress_updates(self):
        job=self.store.create_job('batch',config())
        job['status']='running';self.store.save_job(job)
        requested=copy.deepcopy(job);requested['status']='stopping';self.store.save_job(requested)
        job['progress']={'value':2,'max':4};self.store.save_job(job)
        self.assertEqual(self.store.job(job['id'])['status'],'stopping')
    def test_library_survives_reopen_and_archived_presets_are_retained(self):
        self.store.put('preset',{'id':'a','name':'Fox','archived':True})
        self.store.db.close();self.store=Store(self.temp.name)
        self.assertTrue(self.store.get('preset')[0]['archived'])
    def test_uploaded_image_is_normalized_and_not_addressed_by_user_path(self):
        content=io.BytesIO();Image.new('RGB',(32,32),'red').save(content,format='JPEG')
        asset=self.store.add_image(content.getvalue(),'../../outside.png')
        path=self.store.asset_path(asset['id'])
        self.assertEqual(path.parent,self.store.directory/'images')
        with Image.open(path) as image:
            self.assertEqual(image.format,'PNG')
        self.assertTrue(path.with_suffix('.jpg').is_file())

if __name__=='__main__':unittest.main()
