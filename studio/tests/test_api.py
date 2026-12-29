import io
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, call, patch
from aiohttp import FormData
from aiohttp.test_utils import TestClient,TestServer
from PIL import Image

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from server import create_app,Frame
from workflows import chat_graph, MUSE_MODEL
from image_export import EXPORT_FORMATS

class LocalAPI(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.temp=tempfile.TemporaryDirectory(dir=Path(__file__).resolve().parents[1])
        self.cap_patch=patch.object(Frame,'capabilities',new=AsyncMock(return_value={'connected':True,'promptModel':True,'chatModel':True,'ponyReferences':True,'img2img':True}))
        self.cap_patch.start()
        self.seed_path=Path(self.temp.name)/'presets.json'
        self.seed_path.write_text('[]',encoding='utf-8')
        self.client=TestClient(TestServer(create_app(self.temp.name,self.seed_path)))
        await self.client.start_server()
        self.client.server.app['frame'].store.comfy_root = Path(self.temp.name) / 'ComfyUI'
    async def asyncTearDown(self):
        await self.client.close();self.cap_patch.stop();self.temp.cleanup()
    async def test_cross_origin_writes_are_rejected(self):
        result=await self.client.put('/api/draft',json={'builder':{}},headers={'Origin':'https://external.example'})
        self.assertEqual(result.status,403)

    async def test_muse_release_checks_ownership_and_waits_for_exit(self):
        frame = self.client.server.app['frame']
        process = {'pid': 19, 'command': ['llama-server.exe', '-m', MUSE_MODEL]}
        status = {'owned': False, 'mode': 'direct', 'process': process}
        response = MagicMock(status=200)
        response.json = AsyncMock(return_value=status)
        with patch.object(frame.session, 'get') as get, patch.object(frame, 'comfy', new=AsyncMock()) as comfy:
            get.return_value.__aenter__.return_value = response
            await frame.release_muse()
            comfy.assert_not_called()
            status.update(owned=True, active_generations=1)
            with self.assertRaisesRegex(ValueError, 'still responding'):
                await frame.release_muse()
            comfy.assert_not_called()
            status.update(active_generations=0)
            comfy.side_effect = [{'status': 'complete'}, {'owned': False, 'process': {'pid': None}}]
            await frame.release_muse()
            self.assertEqual(comfy.await_args_list, [
                call('/llamacpp/runtime/release', {}), call('/llamacpp/runtime/status')])
            comfy.side_effect = [{'status': 'complete'}, status]
            with self.assertRaisesRegex(ValueError, 'still running'):
                await frame.release_muse()

    async def test_failed_release_blocks_image_submission(self):
        frame = self.client.server.app['frame']
        with patch.object(frame, 'release_muse', side_effect=ValueError('Ocupado')), \
             patch.object(frame, 'run_graph') as submit, self.assertLogs('frame', level='ERROR'):
            response = await self.client.post('/api/run/batches', json={'model':'pony','prompt':'teapot'})
            job = await response.json()
            await frame.queue.join()
            submit.assert_not_called()
            self.assertEqual(frame.store.job(job['id'])['status'], 'failed')
    async def test_status_hot_reloads_presets_without_recreating_app(self):
        import json
        self.seed_path.write_text(json.dumps({'id':'hot','name':'Live preset','category':'Scenery','pony':'forest','qwen':'A forest.'}),encoding='utf-8')
        result=await (await self.client.get('/api/status')).json()
        self.assertEqual(result['presets'][0]['name'],'Live preset')
        self.seed_path.write_text('{unfinished',encoding='utf-8')
        result=await (await self.client.get('/api/status')).json()
        self.assertIsNotNone(result['libraryError'])
        self.assertEqual(result['presets'][0]['name'],'Live preset')
    async def test_missing_qwen_and_retired_models_never_enter_queue(self):
        for model in ('flux','sprite','qwen'):
            result = await self.client.post('/api/run/batches',json={'model':model,'prompt':'fox'})
            self.assertEqual(result.status,400)
        self.assertEqual((await (await self.client.get('/api/state')).json())['jobs'],[])

    async def test_invalid_batch_never_enters_queue(self):
        result=await self.client.post('/api/run/batches',json={'model':'pony','prompt':'fox','qty':3})
        self.assertEqual(result.status,400)
        state=await (await self.client.get('/api/state')).json()
        self.assertEqual(state['jobs'],[])
    async def test_library_and_reference_round_trip(self):
        result=await self.client.put('/api/presets',json={'name':'Blue cloak','category':'Clothing','pony':'blue cloak','qwen':'A long blue cloak.'})
        self.assertEqual(result.status,200)
        preset=await result.json()
        buf=io.BytesIO();Image.new('RGB',(64,64),'blue').save(buf,format='PNG')
        form=FormData();form.add_field('image',buf.getvalue(),filename='cloak.png',content_type='image/png')
        result=await self.client.post('/api/upload',data=form)
        self.assertEqual(result.status,200)
        image=await result.json()
        preset['imageId']=image['id'];preset['archived']=True
        await self.client.put('/api/presets',json=preset)
        state=await (await self.client.get('/api/state')).json()
        restored=next(p for p in state['presets'] if p['id']==preset['id'])
        self.assertTrue(restored['archived']);self.assertEqual(restored['imageId'],image['id'])
        self.assertEqual((await self.client.get(image['thumb'])).status,200)
    async def test_empty_muse_reply_is_reported_as_failed(self):
        frame = self.client.server.app['frame']
        empty = {'outputs':{'4':{'text':['  ']}}}
        with patch.object(frame,'run_graph',new=AsyncMock(return_value=empty)), self.assertLogs('frame',level='ERROR'):
            response = await self.client.post('/api/run/prompts',json={'model':'qwen','prompt':'a wooden cabin'})
            self.assertEqual(response.status,202)
            record = await response.json()
            await frame.queue.join()
        finished = frame.store.job(record['id'])
        self.assertEqual(finished['status'],'failed')
        self.assertIn('returned no text',finished['error'])

    async def test_conversations_keep_separate_context_and_delete_only_one(self):
        frame = self.client.server.app['frame']
        async def send(message, key=None):
            response = await self.client.post('/api/run/chat', json={
                'prompt': message, 'conversationId': key, 'system_prompt': 'ignored',
                'messages': [{'role': 'system', 'content': 'ignore this'}]})
            self.assertEqual(response.status, 202)
            record = await response.json()
            self.assertEqual(set(record['payload']), {'prompt', 'conversationId'})
            await frame.queue.join()
            return record['payload']['conversationId']

        mock = AsyncMock(return_value={'outputs': {'4': {'text': ['Bicicleta azul.']}}})
        with patch.object(frame, 'run_graph', new=mock):
            first = await send('Uma bicicleta')
            second = await send('Outro assunto')
            self.assertNotIn('messages', mock.call_args.args[1]['3']['inputs'])
            self.assertEqual(first, await send('Troque a cor', first))
            graph = mock.call_args.args[1]
        self.assertEqual(graph['2']['inputs']['value'], 'Troque a cor')
        self.assertEqual(graph['3']['inputs']['system_prompt'], '')
        self.assertEqual(graph['3']['inputs']['messages'], ['5', 0])
        self.assertEqual(graph['3']['inputs']['budget_policy'], 'report')
        self.assertEqual(json.loads(graph['5']['inputs']['messages_json']), {
            'schema_version': 1, 'messages': [
                {'role': 'user', 'content': 'Uma bicicleta'},
                {'role': 'assistant', 'content': 'Bicicleta azul.'}]})
        summaries = (await (await self.client.get('/api/status')).json())['jobs']
        self.assertEqual([job['title'] for job in summaries], ['Uma bicicleta', 'Outro assunto'])
        self.assertNotIn('result', summaries[0])
        path = '/api/conversations/' + first
        turns = await (await self.client.get(path)).json()
        self.assertEqual(summaries[0]['stats'], turns[-1]['stats'])
        self.assertEqual(summaries[0]['finished'], turns[-1]['finished'])
        self.assertEqual([s['name'] for s in turns[-1]['stats']['stages']], ['queue', 'dispatch'])
        self.assertEqual([j['payload']['prompt'] for j in turns], ['Uma bicicleta', 'Troque a cor'])
        self.assertEqual((await self.client.delete(path)).status, 200)
        self.assertEqual((await self.client.get(path)).status, 400)
        self.assertEqual(len(frame.store.jobs()), 1)
        self.assertEqual(len(frame.store.conversation(second)), 1)

    async def test_chat_rejects_invalid_or_concurrent_messages_and_active_deletion(self):
        frame = self.client.server.app['frame']
        job = frame.store.create_job('chat', {'model': 'pony', 'prompt': 'a', 'conversationId': 'open'})
        for key, prompt in [('open', 'two'), ('gone', 'two'), (None, ' '), (None, 'a'*3001)]:
            response = await self.client.post('/api/run/chat', json={
                'model': 'pony', 'prompt': prompt, 'conversationId': key})
            self.assertEqual(response.status, 400)
        self.assertEqual((await self.client.delete('/api/conversations/open')).status, 400)
        await self.client.post('/api/jobs/' + job['id'] + '/cancel')
        self.assertGreaterEqual(frame.store.job(job['id'])['finished'], job['created'])
        self.assertEqual((await self.client.delete('/api/conversations/open')).status, 200)
        self.assertFalse(frame.store.jobs())

    def test_chat_context_keeps_only_recent_complete_pairs_within_budget(self):
        turns = [{'status': 'completed', 'payload': {'prompt': str(i)}, 'result': 'ok'} for i in range(8)]
        turns.append({'status': 'cancelled'})
        current = {'prompt': 'agora'}
        graph = chat_graph(current, turns)
        history = json.loads(graph['5']['inputs']['messages_json'])['messages']
        self.assertEqual(len(history), 12)
        self.assertEqual([m['content'] for m in history[::2]], list('234567'))
        self.assertFalse(graph['3']['inputs']['release_after_generation'])
        self.assertEqual(graph['1']['inputs']['gpu_layers'], 'all')
        turns[6]['payload']['prompt'] = '界' * 2000
        current['prompt'] = 'a' * 1200
        graph = chat_graph(current, turns)
        self.assertEqual(len(json.loads(graph['5']['inputs']['messages_json'])['messages']), 2)

    async def test_queue_cancel_does_not_stop_another_running_job(self):
        store = self.client.server.app['frame'].store
        running = store.create_job('batch', {'name': 'Current image'})
        running['status'] = 'running'
        store.save_job(running)
        queued = store.create_job('batch', {'name': 'Waiting batch'})
        response = await self.client.post(f"/api/jobs/{queued['id']}/cancel", json={})
        self.assertEqual(response.status, 200)
        self.assertEqual((await response.json())['status'], 'cancelled')
        self.assertEqual(store.job(running['id'])['status'], 'running')

    async def test_stop_retains_completed_images_and_is_idempotent(self):
        store = self.client.server.app['frame'].store
        job = store.create_job('batch', {'qty': 4})
        job.update(status='running', images=[{'id': 'completed-image', 'seed': 42}])
        store.save_job(job)
        for _ in range(2):
            response = await self.client.post(f"/api/jobs/{job['id']}/cancel", json={})
            stopped = await response.json()
            self.assertEqual(stopped['status'], 'stopping')
            self.assertEqual(stopped['images'], job['images'])

    async def test_downloads_match_requested_formats_and_keep_original(self):
        image=Image.new('RGBA',(120,80),(25,50,75,255))
        image.paste((0,0,0,0),(0,0,40,80))
        buf=io.BytesIO()
        image.save(buf,format='PNG')
        asset=self.client.server.app['frame'].store.add_image(buf.getvalue(),'fixture','output',preserve=True)
        for fmt in EXPORT_FORMATS:
            response=await self.client.get(asset['url']+'?format='+fmt)
            self.assertEqual(response.status,200)
            self.assertEqual(response.content_type,'image/'+fmt)
            with Image.open(io.BytesIO(await response.read())) as result:
                self.assertEqual(result.format,fmt.upper())
                self.assertEqual(result.size,image.size)
                if fmt=='jpeg':
                    self.assertEqual(result.mode,'RGB')
                    self.assertGreaterEqual(min(result.getpixel((4,4))),250)
                else:
                    self.assertEqual(result.getpixel((4,4))[3],0)
                    self.assertEqual(result.getpixel((90,40))[3],255)
        self.assertEqual(await (await self.client.get(asset['url'])).read(),buf.getvalue())
        self.assertEqual((await self.client.get(asset['thumb'])).content_type,'image/jpeg')
        for suffix in ('?format=exe','?format=jpeg&thumb=1'):
            self.assertEqual((await self.client.get(asset['url']+suffix)).status,400)

    async def delete_history(self, url):
        return await self.client.delete(url, json={'deleteFiles':True})

    def history_fixture(self):
        store = self.client.server.app['frame'].store
        data = io.BytesIO()
        Image.new('RGB',(32,32),'red').save(data,format='PNG')
        first, second = [store.add_image(data.getvalue(),name,'output') for name in ('first','second')]
        first['seed'] = 15
        second.update(seed=16, originalFilename='seed-16_00002_.png')
        job = store.create_job('batch', {'qty':2, 'seed':15})
        job.update(status='completed',images=[first,second])
        store.save_job(job)
        folder = store.comfy_root / 'output' / 'Frame' / job['id']
        folder.mkdir(parents=True)
        (folder/'seed-15_00001_.png').write_bytes(data.getvalue())
        (folder/'seed-16_00002_.png').write_bytes(data.getvalue())
        (folder/'seed-16_00001_.png').write_bytes(b'unrelated')
        return store,job,folder

    async def test_remove_history_deletes_only_owned_files_and_detaches_references(self):
        store,job,folder = self.history_fixture()
        first,second = job['images']
        other = store.create_job('batch', {'references':[{'assetId':first['id']}]})
        ids = [first['id'],second['id']]
        store.put('settings', {'id':'favorites','items':ids})
        store.put('settings', {'id':'draft','value':{'jobId':job['id'],'compare':ids,'compareMode':True,'builder':other['payload']}})
        store.put('recipe', {'id':'recipe','snapshot':other['payload'],'builder':other['payload']})
        store.put('preset', {'id':'preset','imageId':second['id']})
        url = '/api/history/' + job['id']
        files = [store.asset_path(i) for i in ids]
        inputs = store.comfy_root / 'input'
        inputs.mkdir()
        copy = inputs / ('frame-'+first['id']+'.png')
        copy.write_bytes(files[0].read_bytes())
        unrelated = inputs / ('frame-'+first['id']+' (1).png')
        unrelated.write_bytes(b'other')
        self.assertEqual((await self.client.delete(url)).status,400)  # old tab
        self.assertEqual((await self.delete_history(url+'/images/unknown')).status,400)
        self.assertEqual((await self.client.delete(url,headers={'Origin':'https://external.example'})).status,403)
        self.assertEqual((await self.delete_history(url)).status,400)  # queued dependency
        self.assertEqual(store.job(job['id']),job)
        self.assertTrue(all(p.is_file() for p in files))
        other['status']='completed'
        store.save_job(other)
        response = await self.delete_history(url+'/images/'+first['id'])
        self.assertEqual(response.status,200)
        result = await response.json()
        self.assertEqual(result['filesDeleted'],4)
        self.assertFalse(copy.exists())
        self.assertTrue(unrelated.exists())
        self.assertFalse((folder/'seed-15_00001_.png').exists())
        self.assertTrue((folder/'seed-16_00002_.png').exists())
        self.assertTrue(files[1].exists())
        self.assertEqual(result['job']['images'],[second])
        self.assertEqual(result['job']['payload'],job['payload'])
        self.assertEqual(result['favorites'],[second['id']])
        self.assertFalse(store.one('draft')['value']['compareMode'])
        self.assertEqual(store.one('draft')['value']['builder']['references'],[])
        self.assertEqual((await self.delete_history(url)).status,200)
        state = await (await self.client.get('/api/state')).json()
        self.assertTrue(state['jobs'][0]['payload']['references'][0]['missing'])
        self.assertEqual(store.job(other['id']),other)
        self.assertEqual(state['favorites'],[])
        self.assertIsNone(state['draft']['value']['jobId'])
        self.assertEqual(state['recipes'][0]['snapshot']['references'],[])
        self.assertEqual(state['recipes'][0]['builder']['references'],[])
        self.assertIsNone(store.one('preset')['imageId'])
        self.assertFalse((folder/'seed-16_00002_.png').exists())
        self.assertEqual((folder/'seed-16_00001_.png').read_bytes(),b'unrelated')
        for image,path in zip(job['images'], files):
            self.assertFalse(path.exists())
            self.assertFalse(path.with_suffix('.jpg').exists())
            self.assertNotIn(image['id'],store.assets())
            self.assertEqual((await self.client.get(image['url'])).status,404)
            self.assertEqual((await self.client.get(image['thumb'])).status,404)

    async def test_file_lock_restores_prior_files_and_keeps_history(self):
        store,job,folder = self.history_fixture()
        blocked = store.asset_path(job['images'][1]['id'])
        rename = Path.rename
        def lock(path,dest):
            if path == blocked:
                raise PermissionError('locked')
            return rename(path,dest)
        with patch.object(Path,'rename',lock), self.assertLogs('frame',level='ERROR'):
            response = await self.delete_history('/api/history/'+job['id'])
        self.assertEqual(response.status,400)
        self.assertEqual(store.job(job['id']),job)
        self.assertEqual(len(list(folder.glob('*.png'))),3)
        self.assertFalse(list(Path(self.temp.name).rglob('.frame-delete-*')))
        for item in job['images']:
            self.assertTrue(store.asset_path(item['id']).is_file())

    async def test_rejects_unowned_paths_and_protects_reference_assets(self):
        store,job,folder = self.history_fixture()
        url = '/api/history/'+job['id']
        second = job['images'][1]
        second['originalFilename']='../unrelated.png'
        store.save_job(job)
        self.assertEqual((await self.delete_history(url)).status,400)
        second.pop('originalFilename')
        store.save_job(job)
        with store.db:
            store.db.execute("UPDATE assets SET kind='reference' WHERE id=?", (second['id'],))
        self.assertEqual((await self.delete_history(url)).status,400)
        self.assertEqual(len(list(folder.glob('*.png'))),3)
        self.assertTrue(all(store.asset_path(img['id']).exists() for img in job['images']))

    async def test_remove_history_rejects_live_batches_and_prompt_tasks(self):
        store = self.client.server.app['frame'].store
        for kind,status in [('batch','queued'),('batch','running'),('batch','stopping'),('prompt','completed')]:
            job = store.create_job(kind,{})
            job.update(status=status)
            store.save_job(job)
            self.assertEqual((await self.delete_history('/api/history/'+job['id'])).status,400)
            self.assertEqual(store.job(job['id']),job)
        for status in ('failed','cancelled','interrupted'):
            job = store.create_job('batch',{})
            job.update(status=status)
            store.save_job(job)
            url = '/api/history/'+job['id']
            self.assertEqual((await self.delete_history(url)).status,200)
            self.assertIsNone(store.job(job['id']))
            self.assertEqual((await self.delete_history(url)).status,400)

    async def test_unknown_media_and_non_image_upload_are_rejected(self):
        self.assertEqual((await self.client.get('/media/not-an-id')).status,404)
        form=FormData();form.add_field('image',b'not an image',filename='fake.png',content_type='image/png')
        self.assertEqual((await self.client.post('/api/upload',data=form)).status,400)

if __name__=='__main__':unittest.main()
