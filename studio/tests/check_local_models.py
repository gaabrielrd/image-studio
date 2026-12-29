"""Explicit local smoke check. Keep test jobs out of the user's gallery."""
import asyncio
import io
import json
import sys
import tempfile
from pathlib import Path

from aiohttp.test_utils import TestClient, TestServer
from PIL import Image

HERE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(HERE))
from server import create_app

async def main():
    with tempfile.TemporaryDirectory(dir=HERE) as temp:
        app = create_app(temp)
        async with TestClient(TestServer(app)) as client:
            frame = app['frame']
            for _ in range(180):
                caps = await frame.capabilities()
                if caps['connected']:
                    break
                await asyncio.sleep(4)
            assert caps['connected'], 'ComfyUI offline'
            print({k:v for k,v in caps.items() if k != 'queue'}, flush=True)
            assert not any(caps['queue'].get(k) for k in ('queue_running', 'queue_pending'))
            for task in sys.argv[1:]:
                payload = dict(model='qwen', seed=752, prompt='A small ceramic blue teapot on a wooden table by a sunny window.')
                if task == 'muse':
                    payload['changes'] = 'Add a single lemon and use late afternoon light.'
                    kind = 'prompts'
                else:
                    if task == 'loras':
                        assert {'3400689', '3377871'}.issubset(caps['loras'])
                        payload.update(prompt='Anime illustration of a mountain temple at sunrise, terracotta roof tiles, pine trees and mist.',
                                       loras=[{'id':'3400689','strength':.55}, {'id':'3377871','strength':.4}])
                    payload.update(width=512, height=512, steps=4, name='Qwen model check')
                    kind = 'batches'
                response = await client.post('/api/run/' + kind, json=payload)
                job = await response.json()
                assert response.status == 202, job
                print(task, job['id'], flush=True)
                last = None
                while job['status'] in ('queued','running'):
                    await asyncio.sleep(3)
                    job = frame.store.job(job['id'])
                    if job.get('progress') != last:
                        last = job['progress']
                        print(last, flush=True)
                assert job['status'] == 'completed', job.get('error')
                if task == 'muse':
                    assert job['result'].strip()
                    print(job['result'], flush=True)
                else:
                    asset = job['images'][0]
                    raw = await (await client.get(asset['url'])).read()
                    with Image.open(io.BytesIO(raw)) as img:
                        img.load()
                        assert img.size == (512,512)
                        assert json.loads(img.info['frame'])['model'] == 'qwen'
                        assert json.loads(img.info['prompt'])['3']['inputs']['prompt'] == payload['prompt']
                        if task == 'loras':
                            graph = json.loads(img.info['prompt'])
                            assert graph['4']['inputs']['model'] == ['101', 0]
                            assert graph['101']['inputs']['model'] == ['100', 0]
                            for key, adapter in zip(['100','101'], payload['loras']):
                                assert graph[key]['inputs']['lora_name'] == caps['loras'][adapter['id']]
                                assert graph[key]['inputs']['strength_model'] == adapter['strength']
                        print('PNG', img.size, img.mode, img.getextrema(), flush=True)
                        assert any(a != b for a,b in img.convert('RGB').getextrema())
                    original = HERE.parent / 'ComfyUI/output/Frame' / job['id']
                    for p in original.glob('*.png'):
                        if p.resolve().parent == original and p.name.startswith('seed-752_'):
                            p.unlink()
                print('Passed',task, round(job['finished'] - job['created'], 1), flush=True)

if __name__ == '__main__':
    if not sys.argv[1:] or not set(sys.argv[1:]) <= {'muse', 'qwen', 'loras'}:
        raise SystemExit('Specify muse, qwen or loras to run actual local inference.')
    asyncio.run(main())
