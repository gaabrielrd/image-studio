"""Small per-turn metrics. Never store llama.cpp preview or reasoning text."""
import asyncio
import time

import aiohttp


def begin_stage(job, name, now=None):
    stats = job.setdefault('stats', {'stages': [{'name': 'queue', 'start': job['created']}]})
    last = stats['stages'][-1]
    if name != last['name']:
        start = time.time() if now is None else now
        stats['stages'].append({'name': name, 'start': max(last['start'], start)})
        return True
    return False


def counter(value):
    return type(value) is int and value >= 0


class ChatMeter:
    def __init__(self, job):
        self.job = job
        self.stats = job['stats']
        self.first_sample = None
        self.first_chunk_ms = None
        self.task_id = None
        self.sequence = -1

    def event(self, event, now=None):
        data = event.get('data') or {}
        if not isinstance(data, dict) or data.get('prompt_id') != self.job['promptId']:
            return False
        if event['type'] == 'executing':
            stage = {'1': 'load', '2': 'context', '5': 'history', '3': 'input',
                     '4': 'finalize'}.get(str(data.get('node')))
            return bool(stage and begin_stage(self.job, stage, now))
        if event['type'] != 'llamacpp.generation' or str(data.get('node_id')) != '3':
            return False
        seq = data.get('sequence')
        if not counter(seq) or seq <= self.sequence:
            return False
        self.sequence = seq
        stage = {'starting': 'input', 'loading': 'input', 'reasoning': 'reasoning',
                 'generating': 'generate', 'releasing': 'release', 'complete': 'finalize'}.get(data.get('phase'))
        changed = bool(stage and begin_stage(self.job, stage, now))
        progress = data.get('prompt_progress') or {}
        usage = data.get('usage') or {}
        elapsed = data.get('elapsed_ms')
        if self.decoding and self.first_chunk_ms is None and counter(elapsed):
            self.first_chunk_ms = elapsed
        # Some runtimes omit live slot samples. Use the measured stream
        # interval and completed usage when at least two tokens were observed.
        total = usage.get('completion_tokens')
        if (counter(total) and total > 1 and 'tokensPerSecond' not in self.stats
                and self.first_chunk_ms is not None and counter(elapsed)
                and elapsed > self.first_chunk_ms):
            self.stats['tokensPerSecond'] = round(1000 * (total - 1) / (elapsed - self.first_chunk_ms), 3)
            changed = True
        for key, value in (
            ('inputTokens', usage.get('prompt_tokens', progress.get('total'))),
            ('processedTokens', progress.get('processed')),
            ('outputTokens', usage.get('completion_tokens')),
        ):
            if counter(value) and value != self.stats.get(key):
                self.stats[key] = value
                changed = True
        return changed

    @property
    def decoding(self):
        return self.stats['stages'][-1]['name'] in ('reasoning', 'generate')

    def sample(self, slots, now):
        # Only follow one matching local task. The stream's chunk counter
        # includes progress events and is not a token count.
        if not self.decoding or not isinstance(slots, list):
            return False
        running = [s for s in slots if isinstance(s, dict) and s.get('is_processing')]
        if len(running) != 1 or 'inputTokens' not in self.stats:
            return False
        slot = running[0]
        processed = slot.get('n_prompt_tokens_processed')
        cached = slot.get('n_prompt_tokens_cache', 0)
        if not counter(processed) or not counter(cached):
            return False
        if self.stats['inputTokens'] not in (processed, processed + cached):
            return False
        task = slot.get('id_task')
        if not counter(task) or self.task_id not in (None, task):
            return False
        tokens = slot.get('next_token')
        if not isinstance(tokens, list) or len(tokens) != 1 or not isinstance(tokens[0], dict):
            return False
        count = tokens[0].get('n_decoded')
        if not counter(count) or count <= self.stats.get('outputTokens', 0):
            return False
        self.task_id = task
        self.stats['outputTokens'] = count
        if self.first_sample is None:
            self.first_sample = now, count
        else:
            start, initial = self.first_sample
            if now > start:
                self.stats['tokensPerSecond'] = round((count - initial) / (now - start), 3)
        return True

    async def poll(self, session, save, port=8191):
        while True:
            if self.decoding:
                try:
                    async with session.get(f'http://127.0.0.1:{port}/slots',
                                           timeout=aiohttp.ClientTimeout(total=1.5),
                                           allow_redirects=False) as response:
                        if response.status == 200 and self.sample(await response.json(), time.monotonic()):
                            save(self.job)
                except (aiohttp.ClientError, asyncio.TimeoutError, ValueError):
                    pass  # A slow or already released server must not fail the reply.
            await asyncio.sleep(1)
