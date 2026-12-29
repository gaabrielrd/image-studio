"""Validated, immutable generation snapshots and ComfyUI graph construction."""
import json
import math
from pathlib import Path

if __package__:
    from .image_export import EXPORT_FORMATS
else:
    from image_export import EXPORT_FORMATS

ROOT = Path(__file__).resolve().parents[1]
LORAS = {item['id']: item for item in json.loads(
    Path(__file__).with_name('qwen-loras.json').read_text(encoding='utf-8'))}
MODES = {'appearance': 'linear', 'style': 'style transfer', 'composition': 'composition'}
CANVASES = {(512, 512), (768, 768), (1024, 1024), (832, 1216), (1216, 832), (1024, 512), (1024, 256), (768, 384)}
IP_MODEL = 'ip-adapter-plus_sdxl_vit-h.safetensors'
CLIP_MODEL = 'CLIP-ViT-H-14-laion2B-s32B-b79K.safetensors'
MUSE_MODEL = 'Muse-Glimmer-1.5-30B-Uncensored-IQ2_XS.gguf'
MUSE_BINARY = ROOT / 'llm/runtime-cuda/llama-server.exe'
QWEN_MODEL = 'qwen-image-2.1-omni-v0.2-FP8-comfy.safetensors'
QWEN_CLIP = 'qwen3vl_8b_int8_convrot.safetensors'
QWEN_VAE = 'qwen_image_2.1_vae_bf16.safetensors'
QWEN_FILES = {'diffusion_models': QWEN_MODEL, 'text_encoders': QWEN_CLIP, 'vae': QWEN_VAE}

def qwen_available(nodes):
    required = {'UNETLoader', 'CLIPLoader', 'VAELoader', 'TextEncodeQwenImage21',
                'QwenImage21Cache', 'ModelSamplingFlux', 'KSampler', 'EmptyLatentImage', 'VAEDecode', 'SaveImage'}
    return required.issubset(nodes) and all(
        (ROOT / 'ComfyUI/models' / folder / filename).is_file()
        for folder, filename in QWEN_FILES.items()
    )

def text(value, name, limit=12000, required=False):
    if not isinstance(value, str) or len(value) > limit or (required and not value.strip()):
        raise ValueError(f'{name} must be text' + (f' (1–{limit} characters).' if required else f' (up to {limit} characters).'))
    return value.strip()

def number(value, name, lo, hi, integer=False):
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or not lo <= value <= hi or (integer and int(value) != value):
        raise ValueError(f'{name} must be between {lo} and {hi}.')
    return int(value) if integer else float(value)

def validate_loras(items, model):
    if not isinstance(items, list) or (items and model != 'qwen'):
        raise ValueError('These LoRAs require Qwen Image 2.1.')
    selected = {}
    for item in items:
        key = item.get('id') if isinstance(item, dict) else None
        if not isinstance(key, str) or key not in LORAS or key in selected:
            raise ValueError('Choose each LoRA once from the catalog.')
        selected[key] = {'id': key, 'strength': number(item.get('strength'), 'LoRA strength', 0, 2)}
    return list(selected.values())


def validate_snapshot(data, assets):
    if not isinstance(data, dict) or data.get('model') not in ('pony', 'qwen'):
        raise ValueError('Select Pony or Qwen Image 2.1 Omni.')
    model = data['model']
    if data.get('pixelLora'):
        raise ValueError('Pixel art LoRAs are no longer installed. Reload the recipe in Frame.')
    prompt = text(data.get('prompt'), 'Prompt', required=True)
    width, height = data.get('width', 768), data.get('height', 768)
    if type(width) is not int or type(height) is not int or (width, height) not in CANVASES:
        raise ValueError('Select a supported canvas size.')
    output_width = number(data.get('outputWidth', width), 'Output width', 48, 4096, True)
    output_height = number(data.get('outputHeight', height), 'Output height', 48, 4096, True)
    export_format = data.get('exportFormat', 'png')
    if export_format not in EXPORT_FORMATS:
        raise ValueError('This export format is unavailable.')
    export_filter = data.get('exportFilter', 'lanczos')
    if export_filter not in ('nearest', 'lanczos'):
        raise ValueError('Select nearest-neighbor or Lanczos export.')
    qty = data.get('qty', 1)
    if type(qty) is not int or qty not in (1, 2, 4, 6):
        raise ValueError('Batch size must be 1, 2, 4, or 6.')
    refs = data.get('references', [])
    if not isinstance(refs, list) or len(refs) > 3:
        raise ValueError('Use at most three references.')
    validated_refs = []
    modes = set()
    for ref in refs:
        if not isinstance(ref, dict) or ref.get('mode') not in (*MODES, 'img2img'):
            raise ValueError('Invalid reference mode.')
        if ref.get('assetId') not in assets or ref['mode'] in modes:
            raise ValueError('Choose an existing image and use each reference type once.')
        modes.add(ref['mode'])
        validated_refs.append({'assetId': ref['assetId'], 'mode': ref['mode'], 'strength': number(ref.get('strength', .6), 'Reference influence', .05, .95)})
    if model == 'qwen' and any(r['mode'] != 'img2img' for r in validated_refs):
        raise ValueError('Qwen currently supports one image-to-image reference. Use Pony for separate appearance, style, and composition guidance.')
    if 'img2img' in modes and len(modes) > 1:
        raise ValueError('Use image-to-image alone, or combine the three Pony reference types.')
    preset_ids = data.get('presetIds', [])
    if not isinstance(preset_ids, list) or len(preset_ids) > 50 or any(not isinstance(x, str) or len(x) > 100 for x in preset_ids):
        raise ValueError('Invalid preset selection.')
    return {
        'model': model, 'prompt': prompt,
        'negative': text(data.get('negative', ''), 'Negative prompt'),
        'name': text(data.get('name', 'Untitled study'), 'Recipe name', 100),
        'width': width, 'height': height, 'qty': qty,
        'outputWidth': output_width, 'outputHeight': output_height, 'exportFilter': export_filter,
        'exportFormat': export_format,
        'seed': number(data.get('seed', 42), 'Seed', 0, 2**32 - 6, True),
        'steps': number(data.get('steps', 35 if model == 'qwen' else 25), 'Steps', 4, 50, True),
        'cfg': number(data.get('cfg', 5 if model == 'qwen' else 7), 'CFG', 1, 12),
        'references': validated_refs,
        'loras': validate_loras(data.get('loras', []), model),
        'presetIds': list(preset_ids),
    }

def qwen_graph(snapshot):
    # ModelSamplingFlux is ComfyUI's resolution-dependent schedule, shared by Qwen.
    width, height = snapshot['width'], snapshot['height']
    return {
        '1': {'class_type': 'UNETLoader', 'inputs': {'unet_name': QWEN_MODEL, 'weight_dtype': 'default'}},
        '2': {'class_type': 'CLIPLoader', 'inputs': {'clip_name': QWEN_CLIP, 'type': 'qwen_image', 'device': 'default'}},
        '3': {'class_type': 'TextEncodeQwenImage21', 'inputs': {
            'clip': ['2', 0], 'prompt': snapshot['prompt'], 'negative_prompt': snapshot['negative'], 'resolution': 0}},
        '4': {'class_type': 'QwenImage21Cache', 'inputs': {'model': ['1', 0], 'device': 'auto', 'dtype': 'default'}},
        '5': {'class_type': 'EmptyLatentImage', 'inputs': {'width': width, 'height': height, 'batch_size': 1}},
        '6': {'class_type': 'KSampler', 'inputs': {
            'model': ['10', 0], 'positive': ['3', 0], 'negative': ['3', 1], 'latent_image': ['5', 0],
            'sampler_name': 'er_sde', 'scheduler': 'simple', 'denoise': 1.0}},
        '7': {'class_type': 'VAEDecode', 'inputs': {'samples': ['6', 0], 'vae': ['9', 0]}},
        '8': {'class_type': 'SaveImage', 'inputs': {'images': ['7', 0]}},
        '9': {'class_type': 'VAELoader', 'inputs': {'vae_name': QWEN_VAE}},
        '10': {'class_type': 'ModelSamplingFlux', 'inputs': {
            'model': ['4', 0], 'max_shift': 0.6935483870967742, 'base_shift': 0.5,
            'width': width, 'height': height}},
    }

def image_graph(snapshot, seed, uploads, prefix, config=None):
    model = snapshot['model']
    if snapshot.get('pixelLora') or model not in ('pony', 'qwen'):
        raise ValueError('This model is no longer installed.')
    if model == 'qwen':
        graph = qwen_graph(snapshot)
        # Patch the diffusion model before QwenImage21Cache. Keep the original
        # encoder, sampler, VAE and reference branches independent of the stack.
        cache = graph['4']['inputs']
        for index, adapter in enumerate(snapshot.get('loras', []), start=100):
            if not adapter['strength']:
                continue
            node = str(index)
            graph[node] = {'class_type': 'LoraLoaderModelOnly', 'inputs': {
                'model': cache['model'], 'lora_name': adapter['file'],
                'strength_model': adapter['strength']}}
            cache['model'] = [node, 0]
    else:
        graph = json.loads((ROOT / 'pony-v6-api.json').read_text())
        graph['3']['inputs']['text'] = snapshot['prompt']
        graph['4']['inputs']['text'] = snapshot['negative']
        graph['5']['inputs'].update(width=snapshot['width'], height=snapshot['height'], batch_size=1)
    if config:
        if model == 'pony':
            graph['1']['inputs']['ckpt_name'] = config['checkpoint']
            graph['9']['inputs']['vae_name'] = config['ponyVae']
        else:
            graph['1']['inputs']['unet_name'] = config['diffusion']
            graph['2']['inputs']['clip_name'] = config['encoder']
            graph['9']['inputs']['vae_name'] = config['qwenVae']
    graph['6']['inputs'].update(seed=seed, steps=snapshot['steps'], cfg=snapshot['cfg'])
    graph['8']['inputs']['filename_prefix'] = prefix
    model_link = graph['6']['inputs']['model']
    vae_link = ['9', 0]
    for index, ref in enumerate(snapshot['references']):
        node = str(20 + index * 4)
        graph[node] = {'class_type': 'LoadImage', 'inputs': {'image': uploads[ref['assetId']]}}
        if ref['mode'] == 'img2img':
            scale, encode = str(int(node) + 1), str(int(node) + 2)
            graph[scale] = {'class_type': 'ImageScale', 'inputs': {'image': [node, 0], 'upscale_method': 'lanczos', 'width': snapshot['width'], 'height': snapshot['height'], 'crop': 'center'}}
            if model == 'qwen':
                graph['3']['inputs'].update({'images.image_1': [scale, 0], 'vae': vae_link})
            graph[encode] = {'class_type': 'VAEEncode', 'inputs': {'pixels': [scale, 0], 'vae': vae_link}}
            graph['6']['inputs'].update(latent_image=[encode, 0], denoise=round(1 - ref['strength'], 3))
        else:
            graph['10'] = {'class_type': 'IPAdapterModelLoader', 'inputs': {'ipadapter_file': IP_MODEL}}
            graph['11'] = {'class_type': 'CLIPVisionLoader', 'inputs': {'clip_name': CLIP_MODEL}}
            apply = str(int(node) + 1)
            graph[apply] = {'class_type': 'IPAdapterAdvanced', 'inputs': {
                'model': model_link, 'ipadapter': ['10', 0], 'clip_vision': ['11', 0],
                'image': [node, 0], 'weight': ref['strength'], 'weight_type': MODES[ref['mode']],
                'combine_embeds': 'concat', 'start_at': 0., 'end_at': 1., 'embeds_scaling': 'V only',
            }}
            model_link = [apply, 0]
    graph['6']['inputs']['model'] = model_link
    return graph

def muse_graph(prompt, config=None):
    config = config or {}
    model = config.get('textModel', MUSE_MODEL)
    layers = config.get('gpuLayers', -1)
    return {
        '1': {'class_type': 'StartLlamaCppServer', 'inputs': {
            'model': model, 'binary_path': str(MUSE_BINARY), 'host': '127.0.0.1', 'port': config.get('textPort', 8191),
            'context_size': 8192, 'gpu_layers': 'all' if layers == -1 else str(layers),
            'main_gpu': 0, 'threads': str(config.get('threads', 4)),
            'mmproj': '(none - text only)',
            'batch_size': 256, 'flash_attention': True, 'flash_attention_mode': 'on',
            'timeout': '360', 'fit_mode': 'off', 'unload_comfy_models_before_start': True,
            'extra_args': ('--parallel 1 --cache-type-k q8_0 --cache-type-v q8_0 '
                           + ('--override-tensor token_embd.weight=CUDA0 --reasoning-effort low --reasoning-budget 0'
                              if model == MUSE_MODEL and layers == -1 else '')),
        }},
        '2': {'class_type': 'PrimitiveStringMultiline', 'inputs': {'value': prompt}},
        '3': {'class_type': 'LlamaCppGenerate', 'inputs': {
            'prompt': ['2', 0], 'server_url': ['1', 0], 'model': '(use running model)',
            'system_prompt': '', 'thinking_mode': 'off', 'sampling_mode': 'custom',
            'temperature': .65, 'top_p': .9, 'top_k': 40, 'min_p': .05, 'repeat_penalty': 1.05,
            'seed': 42, 'cache_prompt': True, 'request_timeout': 600, 'release_after_generation': False,
        }},
        '4': {'class_type': 'LlamaCppPromptOutput', 'inputs': {'text': ['3', 0], 'plaintext': False}},
    }


def prompt_graph(data, config=None):
    model = data.get('model')
    if model not in ('pony', 'qwen'):
        raise ValueError('Select Pony or Qwen Image 2.1 Omni.')
    idea = text(data.get('prompt'), 'Prompt or idea', required=True)
    changes = text(data.get('changes', ''), 'Refinement instructions', 3000)
    source = json.loads((ROOT / 'llm' / f'workshop-{model}-api.json').read_text())
    graph = muse_graph(idea + ('\n\nRequested changes: ' + changes if changes else ''), config)
    graph['3']['inputs']['system_prompt'] = source['3']['inputs']['system_prompt']
    graph['3']['inputs']['max_tokens'] = 256
    graph['3']['inputs']['seed'] = number(data.get('seed', 42), 'Seed', 0, 2**32 - 1, True)
    if model == 'qwen':
        graph['3']['inputs']['system_prompt'] = (
            'Write a single concise visual prompt in English for Qwen Image 2.1. '
            'Keep the subject, count, style, and any quoted text. Use concrete visual language. '
            'Return only the prompt, under 60 words, without tags or commentary.')
    if changes:
        graph['3']['inputs']['system_prompt'] = 'Revise the existing prompt according to the requested changes. Preserve every unaffected detail. ' + graph['3']['inputs']['system_prompt']
        graph['3']['inputs']['temperature'] = .4
    return graph


def chat_graph(data, previous, config=None):
    """Only the user's message and recent turns, with no system instructions."""
    graph = muse_graph(data['prompt'], config)
    inputs = graph['3']['inputs']
    # Request usage counters from llama.cpp without enforcing a new input limit.
    inputs.update(max_tokens=1536, budget_policy='report')

    # Budget by UTF-8 bytes as a conservative upper bound, leaving room for
    # the template, system instructions and response. Never split an exchange.
    budget = 6300 - len(data['prompt'].encode('utf-8'))
    messages = []
    for job in reversed(previous):
        if job['status'] != 'completed':
            continue
        question, answer = job['payload']['prompt'], job['result']
        budget -= len(question.encode('utf-8')) + len(answer.encode('utf-8'))
        if budget < 0 or len(messages) >= 12:
            break
        messages[:0] = [{'role': 'user', 'content': question},
                        {'role': 'assistant', 'content': answer}]
    if messages:
        graph['5'] = {'class_type': 'LlamaCppMessages', 'inputs': {
            'messages_json': json.dumps({'schema_version': 1, 'messages': messages}, ensure_ascii=False)}}
        inputs['messages'] = ['5', 0]
    return graph
