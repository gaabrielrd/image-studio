import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch

from aiohttp import web
from aiohttp.test_utils import TestClient, TestServer

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import runtime_settings as engine
from server import create_app
from workflows import validate_snapshot, image_graph, prompt_graph, chat_graph


class EngineSettings(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path = Path(self.tmp.name)
        seed = self.path / 'seed.json'
        seed.write_text('[]')
        self.client = TestClient(TestServer(create_app(self.path, seed)))
        await self.client.start_server()
        self.addAsyncCleanup(self.client.close)
        self.frame = self.client.server.app['frame']
        self.nodes = {k: {} for k in set.union(*engine.NODES.values(), {'LlamaCppMessages'})}
        for key, (node, field) in engine.LOADERS.items():
            choices = self.nodes.setdefault(node, {}).setdefault('input', {}).setdefault('required', {})
            choices.setdefault(field, [[]])[0].append(engine.DEFAULTS[key])
        self.nodes['StartLlamaCppServer']['input']['required']['model'][0].append('small.gguf')
        self.nodes['CheckpointLoaderSimple']['input']['required']['ckpt_name'][0].append('other.safetensors')

        async def info(request):
            return web.json_response(self.nodes)

        async def queue(request):
            return web.json_response({'queue_running': [], 'queue_pending': []})

        app = web.Application()
        app.router.add_get('/object_info', info)
        app.router.add_get('/queue', queue)
        self.comfy = TestServer(app)
        await self.comfy.start_server()
        self.addAsyncCleanup(self.comfy.close)
        self.settings = dict(engine.DEFAULTS, comfyPort=self.comfy.port, textPort=9042,
                             textModel='small.gguf', threads=8, gpuLayers=10,
                             checkpoint='other.safetensors', autoStart=False)
        runtime = self.path / 'llama-server.exe'
        runtime.touch()
        (self.path / 'ggml-cuda.dll').touch()
        binary = patch.object(engine, 'MUSE_BINARY', runtime)
        binary.start()
        self.addCleanup(binary.stop)

    async def save(self, **changes):
        return await self.client.put('/api/settings', json={
            'settings': {**self.settings, **changes}, 'previous': engine.DEFAULTS})

    async def test_probe_does_not_commit_and_save_changes_routes(self):
        result = await self.client.post('/api/settings/test', json={'comfyPort': self.comfy.port})
        self.assertIn('small.gguf', (await result.json())['models']['textModel'])
        self.assertEqual(self.frame.config, engine.DEFAULTS)
        self.assertFalse((self.path / 'engine.json').exists())
        result = await self.save()
        self.assertEqual(result.status, 200)
        self.assertEqual(engine.read_settings(self.path), self.settings)
        state = await (await self.client.get('/api/state')).json()
        for key in ['connected', 'chatModel', 'promptModel', 'pony', 'qwen']:
            self.assertTrue(state['capabilities'][key], key)
        self.assertEqual(state['capabilities']['settings'], self.settings)
        self.assertEqual((await self.save(threads=7)).status, 400)
        self.assertEqual(engine.read_settings(self.path), self.settings)

    async def test_invalid_changes_do_not_overwrite_settings(self):
        for changes in [dict(comfyPort=8192), dict(textPort=self.comfy.port), dict(comfyPort=-1),
                        dict(threads=True), dict(textModel='../bad.gguf'), dict(textModel='absent.gguf'),
                        dict(ponyEnabled=False, qwenEnabled=False), dict(host='example.org')]:
            self.assertEqual((await self.save(**changes)).status, 400, changes)
        self.frame.store.create_job('batch', {})
        self.assertEqual((await self.save()).status, 400)
        self.assertFalse((self.path / 'engine.json').exists())

    async def test_loras_are_checked_against_active_loader_and_paths_are_server_owned(self):
        names = [r'Qwen 2.1\qi21-mikkoani.safetensors', 'Qwen 2.1/VNBG Qwen.safetensors',
                 'other/MetalOVAQwen2.1.safetensors']
        self.nodes['LoraLoaderModelOnly'] = {'input': {'required': {'lora_name': [names]}}}
        caps = await (await self.save()).json()
        self.assertEqual(caps['loras'], {'3400689': names[0], '3350056': names[1]})
        body = {'model': 'qwen', 'prompt': 'A temple', 'loras': [{'id': '3448922', 'strength': .8}]}
        self.assertEqual((await self.client.post('/api/run/batches', json=body)).status, 400)
        body['loras'] = [{'id': '3400689', 'strength': .7, 'file': '../fake.safetensors'},
                         {'id': '3350056', 'strength': .45}]
        recipe = await self.client.put('/api/recipes', json={'name': 'Temple', 'snapshot': body})
        self.assertEqual(recipe.status, 200)
        saved = (await recipe.json())['snapshot']
        self.assertEqual(saved['loras'][0], {'id': '3400689', 'strength': .7})
        with patch.object(self.frame.queue, 'put', new=AsyncMock()):
            response = await self.client.post('/api/run/batches', json=body)
            self.assertEqual(response.status, 202)
            job = (await response.json())['payload']
        self.assertEqual([item['file'] for item in job['loras']], names[:2])
        graph = image_graph(job, 42, {}, 'test')
        self.assertEqual(graph['100']['inputs'], {'model': ['1', 0], 'strength_model': .7, 'lora_name': names[0]})
        self.assertEqual(graph['101']['inputs'], {'model': ['100', 0], 'strength_model': .45, 'lora_name': names[1]})
        self.assertEqual(graph['4']['inputs']['model'], ['101', 0])
        self.assertEqual(graph['10']['inputs']['model'], ['4', 0])
        self.assertEqual(graph['6']['inputs']['model'], ['10', 0])

    async def test_disabled_models_never_run(self):
        result = await self.save(textEnabled=False, ponyEnabled=False)
        caps = await result.json()
        self.assertFalse(caps['chatModel'] or caps['promptModel'] or caps['pony'])
        for kind in ['batches', 'chat', 'prompts']:
            result = await self.client.post('/api/run/' + kind, json={'model': 'pony', 'prompt': 'test'})
            self.assertEqual(result.status, 400)
        self.assertEqual(self.frame.store.jobs(), [])

    async def test_offline_port_needs_confirmation_and_cannot_change_files(self):
        port = self.comfy.port
        await self.comfy.close()
        test = await self.client.post('/api/settings/test', json={'comfyPort': port})
        self.assertEqual(await test.json(), {'offline': True})
        config = dict(engine.DEFAULTS, comfyPort=port)
        body = {'previous': engine.DEFAULTS, 'settings': config}
        self.assertEqual((await self.client.put('/api/settings', json=body)).status, 400)
        body['allowOffline'] = True
        bad = dict(body, settings=dict(config, textModel='unknown.gguf'))
        self.assertEqual((await self.client.put('/api/settings', json=bad)).status, 400)
        saved = await self.client.put('/api/settings', json=body)
        self.assertEqual(saved.status, 200)
        self.assertFalse((await saved.json())['connected'])
        self.assertEqual(engine.read_settings(self.path), config)

    async def test_worker_uses_chosen_gguf_and_port(self):
        self.assertEqual((await self.save()).status, 200)
        output = {'outputs': {'4': {'text': ['ok']}}}
        with patch.object(self.frame, 'run_graph', new=AsyncMock(return_value=output)) as run:
            result = await self.client.post('/api/run/chat', json={'prompt': 'test'})
            self.assertEqual(result.status, 202)
            await self.frame.queue.join()
            job, graph = run.await_args.args
            self.assertEqual(job['textModel'], 'small.gguf')
            self.assertEqual(graph['1']['inputs']['port'], 9042)
            self.assertEqual(graph['1']['inputs']['model'], 'small.gguf')

    def test_graph_overrides(self):
        config = dict(self.settings, diffusion='q.safetensors', encoder='clip', ponyVae='a', qwenVae='b')
        for key in ('pony', 'qwen'):
            payload = validate_snapshot({'model': key, 'prompt': 'test'}, {})
            graph = image_graph(payload, 42, {}, 'prefix', config)
            self.assertEqual(graph['9']['inputs']['vae_name'], config[key + 'Vae'])
            if key == 'qwen':
                self.assertEqual(graph['1']['inputs']['unet_name'], 'q.safetensors')
                self.assertEqual(graph['2']['inputs']['clip_name'], 'clip')
            else:
                self.assertEqual(graph['1']['inputs']['ckpt_name'], 'other.safetensors')
        for graph in (prompt_graph(payload, config), chat_graph(payload, [], config)):
            args = graph['1']['inputs']
            self.assertEqual((args['port'], args['gpu_layers'], args['threads']), (9042, '10', '8'))
            self.assertNotIn('CUDA0', args['extra_args'])
