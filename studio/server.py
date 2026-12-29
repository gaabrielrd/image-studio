"""Frame's loopback-only API, SQLite library, and sequential ComfyUI worker."""
import asyncio
import contextlib
import io
import json
import logging
import os
import sqlite3
import time
import uuid
from pathlib import Path
from urllib.parse import urlparse

import aiohttp
from aiohttp import web
from PIL import Image, ImageOps
from workflows import ROOT, MUSE_MODEL, image_graph, prompt_graph, chat_graph, validate_snapshot, text
import runtime_settings as engine
from preset_sync import PresetSync
from image_export import EXPORT_FORMATS, encode_download, export_image
from history_files import owned_files, staged_removal
from chat_stats import ChatMeter, begin_stage

HERE = Path(__file__).resolve().parent
DATA = HERE / 'data'
log = logging.getLogger('frame')
ACTIVE = ('queued', 'running', 'stopping')
from preset_sync import CATEGORIES

def uid():
    return uuid.uuid4().hex

class Store:
    def __init__(self, directory=DATA, comfy_root=None):
        self.directory = Path(directory)
        self.comfy_root = Path(comfy_root) if comfy_root else ROOT / 'ComfyUI'
        self.directory.mkdir(parents=True, exist_ok=True)
        (self.directory / 'images').mkdir(exist_ok=True)
        self.db = sqlite3.connect(self.directory / 'frame.sqlite3')
        self.db.row_factory = sqlite3.Row
        self.db.executescript('''
            PRAGMA journal_mode=WAL;
            CREATE TABLE IF NOT EXISTS documents (id TEXT PRIMARY KEY, kind TEXT NOT NULL, value TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS assets (id TEXT PRIMARY KEY, filename TEXT NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, created REAL NOT NULL, value TEXT NOT NULL);
        ''')
        self.db.commit()

    def put(self, kind, value):
        self.put_many([(kind, value)])
        return value

    def put_many(self, records):
        with self.db:
            for kind, value in records:
                existing = self.db.execute('SELECT kind FROM documents WHERE id=?', (value['id'],)).fetchone()
                if existing and existing[0] != kind:
                    raise ValueError('This identifier is already in use.')
                self.db.execute('INSERT OR REPLACE INTO documents VALUES (?,?,?)', (value['id'], kind, json.dumps(value)))

    def get(self, kind):
        records = [json.loads(row['value']) for row in self.db.execute('SELECT value FROM documents WHERE kind=? ORDER BY rowid', (kind,))]
        if kind == 'preset':
            for preset in records:
                preset.setdefault('qwen', preset.pop('flux', ''))
        return records

    def one(self, key):
        row = self.db.execute('SELECT value FROM documents WHERE id=?', (key,)).fetchone()
        return json.loads(row[0]) if row else None

    def assets(self):
        return {row['id']: dict(row) for row in self.db.execute('SELECT * FROM assets')}

    def add_image(self, content, name, kind='reference', preserve=False):
        image = Image.open(io.BytesIO(content))
        if image.width * image.height > 24_000_000:
            raise ValueError('Choose an image under 24 megapixels.')
        image.load()
        image = ImageOps.exif_transpose(image).convert('RGB')
        asset_id = uid()
        file = self.directory / 'images' / f'{asset_id}.png'
        if preserve and content.startswith(b'\x89PNG'):
            file.write_bytes(content)
        else:
            image.save(file)
        image.thumbnail((640, 640))
        image.save(file.with_suffix('.jpg'), quality=85)
        self.db.execute('INSERT INTO assets VALUES (?,?,?,?)', (asset_id, file.name, name[:200], kind))
        self.db.commit()
        return {'id': asset_id, 'name': name[:200], 'url': '/media/' + asset_id, 'thumb': '/media/' + asset_id + '?thumb=1'}

    def asset_path(self, asset_id):
        row = self.db.execute('SELECT filename FROM assets WHERE id=?', (asset_id,)).fetchone()
        if row is None:
            raise ValueError('Image no longer exists.')
        return self.directory / 'images' / row[0]

    def jobs(self):
        return [json.loads(row[0]) for row in self.db.execute('SELECT value FROM jobs ORDER BY created DESC')]

    def job(self, job_id):
        row = self.db.execute('SELECT value FROM jobs WHERE id=?', (job_id,)).fetchone()
        return json.loads(row[0]) if row else None

    def conversation(self, key):
        if not isinstance(key, str) or not key:
            raise ValueError('Invalid chat.')
        rows = self.db.execute("""
            SELECT value FROM jobs WHERE json_extract(value, '$.kind') = 'chat'
            AND json_extract(value, '$.payload.conversationId') = ? ORDER BY created
        """, (key,))
        turns = [json.loads(row[0]) for row in rows]
        if not turns:
            raise ValueError('Chat not found.')
        return turns

    def remove_conversation(self, key):
        turns = self.conversation(key)
        if any(turn['status'] in ACTIVE for turn in turns):
            raise ValueError('Wait for the reply or cancel it before deleting.')
        with self.db:
            self.db.executemany('DELETE FROM jobs WHERE id=?', [(turn['id'],) for turn in turns])

    def save_job(self, job):
        previous = self.job(job['id'])
        if previous and previous['status'] == 'stopping' and job['status'] == 'running':
            job['status'] = 'stopping'
        self.db.execute('INSERT OR REPLACE INTO jobs VALUES (?,?,?)', (job['id'], job['created'], json.dumps(job)))
        self.db.commit()
        return job

    def history(self):
        # Keep submitted job snapshots immutable, but do not offer deleted
        # references for reuse or request their thumbnails.
        jobs = []
        chats = {}
        assets = self.assets()
        for job in self.jobs():
            # Poll only the latest status per conversation. The full transcript
            # is loaded on demand; its first question supplies the list title.
            if job['kind'] == 'chat':
                payload = job['payload']
                key = payload['conversationId']
                if key not in chats:
                    chats[key] = {k: job[k] for k in ('id', 'created', 'kind', 'status', 'progress')}
                    chats[key].update(stats=job.get('stats'), finished=job.get('finished'))
                    chats[key]['payload'] = {'conversationId': key}
                    chats[key]['textModel'] = job.get('textModel')
                    jobs.append(chats[key])
                chats[key]['title'] = ' '.join(payload['prompt'].split())[:80]
                continue
            jobs.append(job)
            if job['kind'] == 'batch':
                for ref in job['payload'].get('references', []):
                    if ref['assetId'] not in assets:
                        ref['missing'] = True
        return jobs

    def remove_history(self, job_id, image_id=None):
        job = self.job(job_id)
        if not job or job['kind'] != 'batch':
            raise ValueError('Batch not found in history.')
        if job['status'] not in ('completed', 'cancelled', 'failed', 'interrupted'):
            raise ValueError('Wait for the batch to finish or cancel it before removing it.')
        selected = [img for img in job['images'] if image_id is None or img['id'] == image_id]
        if image_id is not None and not selected:
            raise ValueError('Image not found in this batch.')
        removed = {img['id'] for img in selected}
        for other in self.jobs():
            if other['id'] == job_id:
                continue
            if any(img['id'] in removed for img in other['images']):
                raise ValueError('Another batch shares this file.')
            if other['status'] in ('queued', 'running', 'stopping') and any(
                    ref['assetId'] in removed for ref in other['payload'].get('references', [])):
                raise ValueError('Wait for the active generation using this image to finish.')

        def detach(config):
            if isinstance(config, dict) and isinstance(config.get('references'), list):
                config['references'] = [r for r in config['references']
                                        if not isinstance(r, dict) or r.get('assetId') not in removed]

        paths = owned_files(self, job_id, selected)
        with staged_removal(paths) as warnings, self.db:
            self.db.executemany("DELETE FROM assets WHERE id=? AND kind='output'", [(key,) for key in removed])
            for record in self.get('recipe') + self.get('preset'):
                before = json.dumps(record)
                detach(record.get('snapshot'))
                detach(record.get('builder'))
                if record.get('imageId') in removed:
                    record['imageId'] = None
                if before != json.dumps(record):
                    self.db.execute('UPDATE documents SET value=? WHERE id=?', (json.dumps(record), record['id']))
            remaining = [img for img in job['images'] if img['id'] not in removed]
            if remaining:
                job['images'] = remaining
                self.db.execute('UPDATE jobs SET value=? WHERE id=?', (json.dumps(job), job_id))
            else:
                self.db.execute('DELETE FROM jobs WHERE id=?', (job_id,))
                job = None

            favorites = self.one('favorites') or {'id': 'favorites', 'items': []}
            favorites['items'] = [key for key in favorites['items'] if key not in removed]
            self.db.execute('UPDATE documents SET value=? WHERE id=?', (json.dumps(favorites), 'favorites'))
            draft = self.one('draft')
            if draft and isinstance(draft.get('value'), dict):
                state = draft['value']
                detach(state.get('builder'))
                if job is None:
                    for field in ('jobId', 'runJobId'):
                        if state.get(field) == job_id:
                            state[field] = None
                            state['onlyFavorites'] = False
                if isinstance(state.get('compare'), list):
                    state['compare'] = [key for key in state['compare'] if key not in removed]
                    if len(state['compare']) < 2:
                        state['compareMode'] = False
                self.db.execute('UPDATE documents SET value=? WHERE id=?', (json.dumps(draft), 'draft'))
        return {'job': job, 'favorites': favorites['items'], 'removedIds': sorted(removed),
                'filesDeleted': len(paths) - len(warnings), 'pendingFiles': warnings,
                'recipes': self.get('recipe'), 'presets': self.get('preset')}

    def create_job(self, kind, payload, text_model=None):
        job = {'id': uid(), 'created': time.time(), 'kind': kind, 'status': 'queued', 'payload': payload, 'images': [], 'progress': None, 'promptId': None, 'error': None}
        if text_model:
            job['textModel'] = text_model
        if kind == 'chat':
            begin_stage(job, 'queue')
        return self.save_job(job)

def seed_library(store):
    PresetSync(store, HERE / 'seed-presets.json').refresh()

@web.middleware
async def security(request, handler):
    host = request.host.rsplit(':', 1)[0]
    if host not in ('127.0.0.1', 'localhost'):
        raise web.HTTPForbidden(text='Frame accepts loopback hosts only.')
    origin = request.headers.get('Origin')
    if origin and origin not in ('http://127.0.0.1:8192', 'http://localhost:8192', 'http://127.0.0.1:5173', 'http://localhost:5173'):
        raise web.HTTPForbidden(text='Origin is not permitted.')
    try:
        response = await handler(request)
    except (ValueError, TypeError, KeyError, Image.UnidentifiedImageError) as exc:
        response = web.json_response({'error': str(exc)}, status=400)
    except (aiohttp.ClientError, asyncio.TimeoutError) as exc:
        log.warning('ComfyUI request failed: %s', exc)
        response = web.json_response({'error': 'ComfyUI is unavailable. Start ComfyUI, then try again.'}, status=503)
    response.headers.update({'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'Cache-Control': 'no-store'})
    response.headers['Content-Security-Policy'] = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'"
    return response

class Frame:
    def __init__(self, store, preset_path=None):
        self.store = store
        self.preset_sync = PresetSync(store, preset_path or HERE / 'seed-presets.json')
        self.queue = asyncio.Queue()
        self.session = None
        self.worker_task = None
        self.config = engine.read_settings(store.directory)
        self.node_cache = None

    @property
    def base_url(self):
        return f"http://127.0.0.1:{self.config['comfyPort']}"

    async def comfy(self, path, payload=None):
        async with self.session.request('POST' if payload is not None else 'GET', self.base_url + path, json=payload, allow_redirects=False, timeout=aiohttp.ClientTimeout(total=30)) as response:
            if response.status >= 400:
                raise ValueError('ComfyUI rejected the request: ' + (await response.text())[:1500])
            return await response.json()

    async def discover(self, port):
        url = f'http://127.0.0.1:{engine.check_port(port)}'
        async with self.session.get(url + '/object_info', allow_redirects=False,
                                    timeout=aiohttp.ClientTimeout(total=5)) as response:
            if response.status != 200:
                raise ValueError('Could not read the ComfyUI model list.')
            return engine.describe(await response.json())

    async def capabilities(self):
        config = self.config
        port = config['comfyPort']
        caps = {'connected': False, 'exportFormats': EXPORT_FORMATS, 'promptModel': False,
                'chatModel': False, 'ponyReferences': False, 'img2img': False,
                'pony': False, 'qwen': False, 'settings': config, 'loras': {}}
        try:
            cache = self.node_cache
            if not cache or cache[0] != port or time.monotonic() - cache[1] > 10:
                catalog = await self.discover(port)
                self.node_cache = (port, time.monotonic(), catalog)
            else:
                catalog = cache[2]
            text_ready = engine.available(config, catalog, 'text')
            queue = await self.comfy('/queue')
            caps.update(connected=True, queue=queue, promptModel=text_ready, loras=catalog['loras'],
                        chatModel=text_ready and catalog['messages'],
                        pony=engine.available(config, catalog, 'pony'),
                        qwen=engine.available(config, catalog, 'qwen'),
                        ponyReferences=catalog['ponyReferences'], img2img=catalog['img2img'])
        except (aiohttp.ClientError, asyncio.TimeoutError, ValueError):
            self.node_cache = None
        return caps

    async def settings(self, request):
        if request.content_type != 'application/json':
            raise ValueError('Use JSON for this request.')
        data = await request.json()
        if not isinstance(data, dict):
            raise ValueError('Invalid engine settings. Reopen Settings.')
        probe = request.method == 'POST'
        config = data if probe else engine.validate(data.get('settings'))
        try:
            catalog = await self.discover(config.get('comfyPort'))
        except aiohttp.ClientConnectorError as exc:
            if not isinstance(exc.os_error, ConnectionRefusedError):
                raise
            if probe:
                return web.json_response({'offline': True})
            # Only defer a port change after explicit confirmation. Never
            # accept a new model filename without checking the loader list.
            if data.get('allowOffline') is not True or not config['autoStart']:
                raise ValueError('Test the connection before saving an offline port.') from exc
            if any(config[k] != self.config[k] for k in engine.LOADERS):
                raise ValueError('Connect to ComfyUI before changing model files.') from exc
            catalog = None
        if probe:
            return web.json_response(catalog)
        if catalog:
            for group in engine.GROUPS:
                if config[group + 'Enabled'] and not engine.available(config, catalog, group):
                    raise ValueError('Select installed models or disable unavailable workflows.')
        # No await between the queue check and commit. Submissions also check
        # that their capability snapshot is current after their last await.
        if data.get('previous') != self.config:
            raise ValueError('Settings changed in another tab. Reopen Settings.')
        if any(j['status'] in ACTIVE for j in self.store.jobs()):
            raise ValueError('Wait for the queue to finish before changing models or ports.')
        try:
            engine.write_settings(self.store.directory, config)
        except OSError as error:
            raise ValueError('Could not write the settings file.') from error
        self.config = config
        self.node_cache = (config['comfyPort'], time.monotonic(), catalog) if catalog else None
        return web.json_response(await self.capabilities())

    async def start(self, app):
        self.session = aiohttp.ClientSession()
        (self.store.directory / 'server.pid').write_text(str(os.getpid()))
        self.preset_sync.refresh()
        # Never silently resubmit an interrupted generation after a restart.
        for job in self.store.jobs():
            if job['status'] in ('running', 'stopping'):
                job.update(status='interrupted', error='Frame restarted during this task. Completed images were retained. Create a new batch to continue.')
                self.store.save_job(job)
        for job in reversed(self.store.jobs()):
            if job['status'] == 'queued':
                await self.queue.put(job['id'])
        self.worker_task = asyncio.create_task(self.worker())

    async def stop(self, app):
        self.worker_task.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await self.worker_task
        await self.session.close()
        self.store.db.close()

    async def upload_reference(self, asset_id):
        file = self.store.asset_path(asset_id)
        form = aiohttp.FormData()
        form.add_field('image', file.read_bytes(), filename='frame-' + asset_id + '.png', content_type='image/png')
        form.add_field('type', 'input')
        form.add_field('overwrite', 'false')
        async with self.session.post(self.base_url + '/upload/image', data=form, allow_redirects=False) as response:
            if response.status != 200:
                raise ValueError('ComfyUI could not accept the reference image.')
            result = await response.json()
        return '/'.join(filter(None, [result.get('subfolder'), result['name']]))

    async def release_muse(self):
        # Only release the managed text server, never an attached endpoint.
        path = '/llamacpp/runtime/'
        async with self.session.get(self.base_url + path + 'status', allow_redirects=False, timeout=aiohttp.ClientTimeout(total=10)) as response:
            if response.status == 404:  # Image-only ComfyUI without the text extension.
                return
            response.raise_for_status()
            status = await response.json()
        process = status.get('process') or {}
        if not status.get('owned') or status.get('mode') != 'direct':
            return
        last_model = next((j['textModel'] for j in self.store.jobs()
                           if j.get('textModel') and j['status'] == 'completed'), MUSE_MODEL)
        managed = {Path(last_model).name, Path(self.config['textModel']).name}
        if not any(Path(arg).name in managed for arg in process.get('command', [])):
            return
        if status.get('active_generations'):
            raise ValueError('The text model is still responding. Wait before generating images.')
        result = await self.comfy(path + 'release', {})
        if result.get('status') != 'complete':
            raise ValueError('GPU memory is still in use. Try again shortly.')
        after = await self.comfy(path + 'status')
        if after.get('owned') or (after.get('process') or {}).get('pid'):
            raise ValueError('The text server is still running. Wait before generating images.')

    async def run_graph(self, job, graph):
        client_id = 'frame-' + uid()
        meter = ChatMeter(job) if job['kind'] == 'chat' else None
        sampling = None
        # WebSocket reports actual sampler steps; history remains the completion authority.
        ws = await self.session.ws_connect(self.base_url.replace('http:', 'ws:') + '/ws?clientId=' + client_id, timeout=aiohttp.ClientWSTimeout(ws_close=10))
        try:
            result = await self.comfy('/prompt', {'prompt': graph, 'client_id': client_id})
            prompt_id = result['prompt_id']
            job.update(promptId=prompt_id, progress={'phase': 'Waiting for ComfyUI', 'value': 0, 'max': 1})
            self.store.save_job(job)
            if meter:
                sampling = asyncio.create_task(meter.poll(self.session, self.store.save_job, self.config['textPort']))
            started = time.monotonic()
            while time.monotonic() - started < 7200:
                try:
                    message = await ws.receive(timeout=1)
                    if message.type == aiohttp.WSMsgType.TEXT:
                        event = json.loads(message.data)
                        if meter:
                            if meter.event(event):
                                self.store.save_job(job)
                            # Drain live snapshots through the terminal event before
                            # consulting history. A timeout also checks history.
                            if event['type'] not in ('execution_success', 'execution_error', 'execution_interrupted'):
                                continue
                        elif event['type'] == 'progress':
                            data = event['data']
                            if data.get('prompt_id', prompt_id) == prompt_id:
                                job['progress'] = {'phase': 'Sampling', 'value': data['value'], 'max': data['max']}
                        elif event['type'] == 'executing' and event['data'].get('node'):
                            node = str(event['data']['node'])
                            job['progress'] = {'phase': graph.get(node, {}).get('class_type', 'Processing'), 'value': 0, 'max': 1}
                        if not meter:
                            self.store.save_job(job)
                    elif message.type in (aiohttp.WSMsgType.CLOSED, aiohttp.WSMsgType.ERROR):
                        await asyncio.sleep(1)
                except asyncio.TimeoutError:
                    pass
                history = await self.comfy('/history/' + prompt_id)
                if prompt_id in history:
                    entry = history[prompt_id]
                    if entry['status']['status_str'] != 'success':
                        errors = [m[1].get('exception_message', '') for m in entry['status'].get('messages', []) if m[0] == 'execution_error']
                        raise ValueError('; '.join(errors) or 'ComfyUI execution did not succeed. See its console for details.')
                    return entry
            raise ValueError('ComfyUI did not finish within two hours. The task was not resubmitted; check ComfyUI before retrying.')
        finally:
            if sampling:
                sampling.cancel()
                with contextlib.suppress(asyncio.CancelledError):
                    await sampling
            await ws.close()

    async def worker(self):
        while True:
            job_id = await self.queue.get()
            job = self.store.job(job_id)
            try:
                if not job or job['status'] != 'queued':
                    continue
                job['status'] = 'running'
                if job['kind'] == 'chat':
                    begin_stage(job, 'dispatch')
                self.store.save_job(job)
                if job['kind'] in ('prompt', 'chat'):
                    payload = job['payload']
                    if job['kind'] == 'chat':
                        graph = chat_graph(payload, self.store.conversation(payload['conversationId']), self.config)
                    else:
                        graph = prompt_graph(payload, self.config)
                    entry = await self.run_graph(job, graph)
                    job['result'] = '\n'.join(entry['outputs']['4']['text']).strip()
                    if not job['result']:
                        raise ValueError('The model returned no text. Try a shorter message.')
                else:
                    snapshot = job['payload']
                    job['progress'] = {'phase': 'ReleaseMuse', 'value': 0, 'max': 1}
                    self.store.save_job(job)
                    await self.release_muse()
                    uploads = {r['assetId']: await self.upload_reference(r['assetId']) for r in snapshot['references']}
                    for index in range(snapshot['qty']):
                        if self.store.job(job_id)['status'] == 'stopping':
                            break
                        job['current'] = index + 1
                        seed = snapshot['seed'] + index
                        graph = image_graph(snapshot, seed, uploads, 'Frame/' + job_id + '/seed-' + str(seed), self.config)
                        entry = await self.run_graph(job, graph)
                        output = entry['outputs']['8']['images'][0]
                        from urllib.parse import urlencode
                        async with self.session.get(self.base_url + '/view?' + urlencode(output), allow_redirects=False) as response:
                            if response.status != 200:
                                raise ValueError('Generated image could not be retrieved.')
                            content = await response.read()
                        if 'outputWidth' in snapshot or 'outputHeight' in snapshot:
                            content = export_image(content, snapshot, seed)
                        asset = self.store.add_image(content, f'{snapshot["name"]} · seed {seed}', 'output', preserve=True)
                        asset.update(seed=seed, promptId=job['promptId'], originalFilename=output['filename'],
                                     width=snapshot.get('outputWidth', snapshot['width']),
                                     height=snapshot.get('outputHeight', snapshot['height']),
                                     exportFormat=snapshot.get('exportFormat', 'png'),
                                     exportFilter=snapshot.get('exportFilter', 'lanczos'))
                        job['images'].append(asset)
                        stopping = self.store.job(job_id)['status'] == 'stopping'
                        if stopping:
                            job['status'] = 'stopping'
                        self.store.save_job(job)
                        if stopping:
                            break
                stopping = self.store.job(job_id)['status'] == 'stopping'
                if stopping and job['kind'] == 'chat':
                    job.pop('result', None)
                job.update(status='cancelled' if stopping else 'completed', progress=None, finished=time.time())
                self.store.save_job(job)
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                log.exception('Task %s failed', job_id)
                job.update(status='failed', error=str(exc), progress=None)
                if job['kind'] == 'chat':
                    job['finished'] = time.time()
                self.store.save_job(job)
            finally:
                self.queue.task_done()

def create_app(directory=DATA, preset_path=None):
    frame = Frame(Store(directory), preset_path)
    app = web.Application(middlewares=[security], client_max_size=32 * 1024 * 1024)
    app['frame'] = frame
    app.on_startup.append(frame.start)
    app.on_cleanup.append(frame.stop)

    async def state(request):
        frame.preset_sync.refresh()
        return web.json_response({'presets': frame.store.get('preset'), 'libraryError': frame.preset_sync.error, 'recipes': frame.store.get('recipe'), 'draft': frame.store.one('draft'), 'favorites': (frame.store.one('favorites') or {}).get('items', []), 'jobs': frame.store.history(), 'capabilities': await frame.capabilities()})

    async def status(request):
        frame.preset_sync.refresh()
        caps = await frame.capabilities()
        return web.json_response({'presets': frame.store.get('preset'), 'libraryError': frame.preset_sync.error, 'jobs': frame.store.history(), 'capabilities': caps, 'favorites': (frame.store.one('favorites') or {}).get('items', [])})

    async def document(request):
        if request.content_type != 'application/json':
            raise ValueError('Use JSON for this request.')
        data = await request.json()
        kind = request.match_info['kind']
        if kind == 'presets':
            p = {'id': data.get('id') or uid(), 'name': text(data.get('name'), 'Name', 100, True), 'category': data.get('category'), 'pony': text(data.get('pony', ''), 'Pony wording', 4000), 'qwen': text(data.get('qwen', data.get('flux', '')), 'Qwen wording', 4000), 'imageId': data.get('imageId'), 'archived': bool(data.get('archived', False))}
            if p['category'] not in CATEGORIES:
                raise ValueError('Select a valid preset category.')
            if p['imageId'] and p['imageId'] not in frame.store.assets():
                raise ValueError('Choose an existing image.')
            result = frame.store.put('preset', p)
        elif kind == 'recipes':
            snapshot = validate_snapshot(data['snapshot'], frame.store.assets())
            result = frame.store.put('recipe', {'id': data.get('id') or uid(), 'name': text(data.get('name'), 'Recipe name', 100, True), 'snapshot': snapshot, 'builder': data.get('builder', {}), 'updated': time.time()})
        elif kind == 'draft':
            if len(json.dumps(data)) > 50000:
                raise ValueError('Draft is too large.')
            result = frame.store.put('settings', {'id': 'draft', 'value': data})
        elif kind == 'favorites':
            assets = frame.store.assets()
            items = data.get('items', [])
            if not isinstance(items, list) or len(items) > 10000 or any(x not in assets for x in items):
                raise ValueError('Invalid favorites list.')
            result = frame.store.put('settings', {'id': 'favorites', 'items': list(dict.fromkeys(items))})
        else:
            raise web.HTTPNotFound()
        return web.json_response(result)

    async def upload(request):
        reader = await request.multipart()
        part = await reader.next()
        if part is None or part.name != 'image':
            raise ValueError('Choose an image file.')
        chunks = bytearray()
        while chunk := await part.read_chunk():
            chunks.extend(chunk)
            if len(chunks) > 20 * 1024 * 1024:
                raise ValueError('Choose an image under 20 MB.')
        try:
            result = frame.store.add_image(bytes(chunks), part.filename or 'Reference image')
        except (OSError, Image.DecompressionBombError) as exc:
            raise ValueError('Choose a valid PNG, JPEG, or WebP image under 24 megapixels.') from exc
        return web.json_response(result)

    async def submit(request):
        if request.content_type != 'application/json':
            raise ValueError('Use JSON for this request.')
        data = await request.json()
        kind = request.match_info['kind']
        config = frame.config
        caps = await frame.capabilities()
        if frame.config is not config:
            raise ValueError('Engine settings changed. Review the model and try again.')
        if not caps['connected']:
            raise ValueError('Start ComfyUI before queuing a task.')
        if len([j for j in frame.store.jobs() if j['status'] in ACTIVE]) >= 20:
            raise ValueError('The queue is full. Wait for existing tasks to finish.')
        if kind == 'batches':
            payload = validate_snapshot(data, frame.store.assets())
            for adapter in payload['loras']:
                filename = caps.get('loras', {}).get(adapter['id'])
                if not filename:
                    raise ValueError('A selected LoRA is missing. Remove it or install it in ComfyUI.')
                adapter['file'] = filename
            if payload['model'] == 'pony' and not caps.get('pony', True):
                raise ValueError('Pony is unavailable. Check Settings.')
            if payload['model'] == 'qwen' and not caps.get('qwen'):
                raise ValueError('Qwen Image 2.1 Omni is unavailable. Check the weights and ComfyUI nodes.')
            if any(r['mode'] != 'img2img' for r in payload['references']) and not caps['ponyReferences']:
                raise ValueError('Pony reference adapters are unavailable. Check the installed models and restart ComfyUI.')
            job_kind = 'batch'
        elif kind == 'prompts':
            if not caps['promptModel']:
                raise ValueError('The local prompt model nodes are unavailable.')
            prompt_graph(data)
            payload = {key: data[key] for key in ('model', 'prompt', 'changes', 'seed') if key in data}
            job_kind = 'prompt'
        elif kind == 'chat':
            if not caps.get('chatModel'):
                raise ValueError('Chat is unavailable. Check ComfyUI and Settings.')
            if not isinstance(data, dict):
                raise ValueError('Invalid message.')
            prompt = data.get('prompt')
            if not isinstance(prompt, str) or not prompt.strip() or len(prompt) > 3000 or len(prompt.encode()) > 6000:
                raise ValueError('Write a message of up to 3,000 characters and 6,000 bytes.')
            key = data.get('conversationId')
            if key is None:
                key = uid()
            elif any(turn['status'] in ACTIVE for turn in frame.store.conversation(key)):
                raise ValueError('Wait for the previous reply in this chat.')
            payload = {'conversationId': key, 'prompt': prompt.strip()}
            job_kind = 'chat'
        else:
            raise web.HTTPNotFound()
        if job_kind == 'batch':
            payload['modelFiles'] = {k: config[k] for k in engine.GROUPS[payload['model']]}
        job = frame.store.create_job(job_kind, payload, config['textModel'] if job_kind != 'batch' else None)
        await frame.queue.put(job['id'])
        return web.json_response(job, status=202)

    async def conversation(request):
        return web.json_response(frame.store.conversation(request.match_info['id']))

    async def remove_conversation(request):
        frame.store.remove_conversation(request.match_info['id'])
        return web.json_response({'removed': True})

    async def remove_history(request):
        # An older open tab still promises to preserve the files.
        if request.content_type != 'application/json' or (await request.json()) != {'deleteFiles': True}:
            raise ValueError('Refresh the page and confirm deletion from disk.')
        try:
            result = frame.store.remove_history(request.match_info['id'], request.match_info.get('image'))
        except (OSError, sqlite3.Error) as exc:
            log.exception('Failed to delete history files')
            raise ValueError('Could not delete files. Close any open files and try again.') from exc
        return web.json_response(result)

    async def cancel(request):
        job = frame.store.job(request.match_info['id'])
        if not job:
            raise web.HTTPNotFound()
        if job['status'] == 'queued':
            job['status'] = 'cancelled'
            if job['kind'] == 'chat':
                job['finished'] = time.time()
        elif job['status'] == 'running':
            job['status'] = 'stopping'
        return web.json_response(frame.store.save_job(job))

    encoder_slots = asyncio.Semaphore(2)

    async def media(request):
        asset_id = request.match_info['id']
        try:
            path = frame.store.asset_path(asset_id)
        except ValueError:
            raise web.HTTPNotFound()
        if 'format' in request.query:
            fmt = request.query['format']
            if fmt not in EXPORT_FORMATS or 'thumb' in request.query:
                raise ValueError('This export format is unavailable.')
            if fmt != 'png':
                async with encoder_slots:
                    content = await asyncio.to_thread(encode_download, path, fmt)
                return web.Response(body=content, content_type='image/' + fmt)
        if request.query.get('thumb') == '1':
            path = path.with_suffix('.jpg')
        return web.FileResponse(path)

    async def frontend(request):
        dist = HERE / 'dist'
        relative = request.match_info.get('path', '')
        path = (dist / relative).resolve()
        if not path.is_relative_to(dist.resolve()):
            raise web.HTTPNotFound()
        if not path.is_file():
            path = dist / 'index.html'
        if not path.exists():
            return web.Response(text='Build Frame first: cd studio && npm run build', status=503)
        return web.FileResponse(path)

    app.router.add_get('/api/state', state)
    app.router.add_get('/api/status', status)
    app.router.add_post('/api/upload', upload)
    app.router.add_post('/api/jobs/{id}/cancel', cancel)
    app.router.add_get('/api/conversations/{id}', conversation)
    app.router.add_delete('/api/conversations/{id}', remove_conversation)
    app.router.add_delete('/api/history/{id}', remove_history)
    app.router.add_delete('/api/history/{id}/images/{image}', remove_history)
    app.router.add_post('/api/run/{kind}', submit)
    app.router.add_post('/api/settings/test', frame.settings)
    app.router.add_put('/api/settings', frame.settings)
    app.router.add_put('/api/{kind}', document)
    app.router.add_get('/media/{id}', media)
    app.router.add_get('/{path:.*}', frontend)
    return app

if __name__ == '__main__':
    logging.basicConfig(level=logging.INFO, format='%(asctime)s %(levelname)s %(message)s')
    web.run_app(create_app(), host='127.0.0.1', port=8192, access_log=None)
