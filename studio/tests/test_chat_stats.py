import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from chat_stats import ChatMeter, begin_stage


class ChatStatsTests(unittest.TestCase):
    def setUp(self):
        self.job = {'created': 100, 'promptId': 'mine'}
        begin_stage(self.job, 'dispatch', 104)
        self.meter = ChatMeter(self.job)
        self.stats = self.job['stats']

    def event(self, phase, seq, when, **fields):
        data = {'node_id': '3', 'prompt_id': 'mine', 'phase': phase,
                'sequence': seq, 'prompt_progress': {'total': 90, 'processed': 90},
                'chunks': 85, 'thinking': {'text': 'private'}, **fields}
        return self.meter.event({'type': 'llamacpp.generation', 'data': data}, when)

    def slot(self, count, task=12, prompt=90):
        return {'is_processing': True, 'id_task': task, 'n_prompt_tokens_processed': prompt,
                'next_token': [{'n_decoded': count}]}

    def test_phase_timing_and_counts_ignore_previews_and_unrelated_events(self):
        self.meter.event({'type': 'executing', 'data': {'node': '1', 'prompt_id': 'mine'}}, 105)
        self.assertFalse(self.event('generating', 1, 106, prompt_id='other'))
        self.assertFalse(self.event('generating', 1, 106, node_id='4'))
        self.event('loading', 2, 112)
        self.event('loading', 3, 113)
        self.event('reasoning', 4, 120)
        self.assertFalse(self.event('loading', 2, 121))
        self.assertNotIn('outputTokens', self.stats)
        self.assertNotIn('private', str(self.job))
        self.assertTrue(self.meter.sample([self.slot(3)], 120))
        self.event('generating', 5, 121)
        self.assertTrue(self.meter.sample([self.slot(13)], 122))
        self.assertEqual(self.stats['tokensPerSecond'], 5)
        self.event('releasing', 6, 124, usage={'prompt_tokens': 90, 'completion_tokens': 22})
        self.assertFalse(self.meter.sample([self.slot(25)], 125))
        self.event('complete', 7, 126)
        self.assertEqual(self.stats['outputTokens'], 22)
        self.assertEqual(self.stats['inputTokens'], 90)
        self.assertEqual([s['start'] for s in self.stats['stages']], [100,104,105,112,120,121,124,126])

    def test_unavailable_or_ambiguous_slot_does_not_invent_speed(self):
        self.assertFalse(self.meter.sample([self.slot(10)], 109))
        self.event('generating', 1, 120)
        for slots in [[], {}, [None], [self.slot(7), self.slot(8)], [self.slot(7, prompt=85)]]:
            self.assertFalse(self.meter.sample(slots, 120))
        self.assertTrue(self.meter.sample([self.slot(5)], 120))
        self.assertFalse(self.meter.sample([self.slot(8, task=13)], 121))
        self.assertNotIn('tokensPerSecond', self.stats)
        self.assertEqual(self.stats['outputTokens'], 5)

    def test_cached_history_counts_towards_the_input_and_tracks_live_rate(self):
        self.event('reasoning', 1, 115)
        for n in (5, 11):
            slot = dict(self.slot(n, prompt=20), n_prompt_tokens_cache=70)
            self.assertTrue(self.meter.sample([slot], 115 + n / 3))
        self.assertEqual(self.stats['tokensPerSecond'], 3)

    def test_final_usage_without_slot_samples_excludes_input_time(self):
        self.event('generating', 1, 120, elapsed_ms=10000)
        self.event('complete', 2, 123, elapsed_ms=13000, usage={'completion_tokens': 10})
        self.assertEqual(self.stats['tokensPerSecond'], 3)
