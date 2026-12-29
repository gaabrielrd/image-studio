"""Local Frame engine settings shared by the launcher and API."""
import json
from pathlib import Path

from workflows import LORAS, MUSE_MODEL, MUSE_BINARY, QWEN_MODEL, QWEN_CLIP, QWEN_VAE, IP_MODEL, CLIP_MODEL, ROOT

PONY_GRAPH = json.loads((ROOT / 'pony-v6-api.json').read_text(encoding='utf-8'))
DEFAULTS = {
    'comfyPort': 8188, 'textPort': 8191, 'autoStart': True,
    'ponyEnabled': True, 'qwenEnabled': True, 'textEnabled': True,
    'checkpoint': PONY_GRAPH['1']['inputs']['ckpt_name'],
    'ponyVae': PONY_GRAPH['9']['inputs']['vae_name'],
    'diffusion': QWEN_MODEL, 'encoder': QWEN_CLIP, 'qwenVae': QWEN_VAE,
    'textModel': MUSE_MODEL, 'gpuLayers': -1, 'threads': 4,
}
LOADERS = {
    'checkpoint': ('CheckpointLoaderSimple', 'ckpt_name'),
    'ponyVae': ('VAELoader', 'vae_name'),
    'diffusion': ('UNETLoader', 'unet_name'),
    'encoder': ('CLIPLoader', 'clip_name'),
    'qwenVae': ('VAELoader', 'vae_name'),
    'textModel': ('StartLlamaCppServer', 'model'),
}
GROUPS = {'pony': ('checkpoint', 'ponyVae'), 'qwen': ('diffusion', 'encoder', 'qwenVae'),
          'text': ('textModel',)}
COMMON = {'KSampler', 'EmptyLatentImage', 'VAEDecode', 'SaveImage'}
NODES = {
    'pony': COMMON | {'CLIPSetLastLayer', 'CLIPTextEncode'},
    'qwen': COMMON | {'TextEncodeQwenImage21', 'QwenImage21Cache', 'ModelSamplingFlux'},
    'text': {'LlamaCppGenerate', 'PrimitiveStringMultiline', 'LlamaCppPromptOutput'},
}


def check_port(port):
    if type(port) is not int or not 1024 <= port <= 65535 or port in (8192, 5173):
        raise ValueError('Use a port from 1024 to 65535, excluding 8192 and 5173.')
    return port


def validate(data):
    if not isinstance(data, dict) or data.keys() != DEFAULTS.keys():
        raise ValueError('Invalid engine settings. Reopen Settings.')
    if any(type(data[k]) is not type(v) for k, v in DEFAULTS.items()):
        raise ValueError('Check the settings and enter whole numbers.')
    if check_port(data['comfyPort']) == check_port(data['textPort']):
        raise ValueError('ComfyUI and llama.cpp need different ports.')
    if not -1 <= data['gpuLayers'] <= 256 or not 1 <= data['threads'] <= 256:
        raise ValueError('Use 1–256 threads and −1 to 256 GPU layers.')
    if not data['ponyEnabled'] and not data['qwenEnabled']:
        raise ValueError('Enable at least one image workflow.')
    for key in LOADERS:
        if not valid_filename(data[key]):
            raise ValueError('Invalid model filename.')
    return data


def valid_filename(value):
    return (isinstance(value, str) and 0 < len(value) <= 512
            and not value.startswith(('/', '\\', '-')) and ':' not in value
            and '..' not in value.replace('\\', '/').split('/')
            and value.isprintable())


def read_settings(directory):
    path = Path(directory) / 'engine.json'
    if not path.exists():
        return DEFAULTS.copy()
    return validate({**DEFAULTS, **json.loads(path.read_text(encoding='utf-8'))})


def write_settings(directory, data):
    path = Path(directory) / 'engine.json'
    tmp = path.with_suffix('.tmp')
    tmp.write_text(json.dumps(validate(data), indent=2), encoding='utf-8')
    tmp.replace(path)


def choices(nodes, node, field):
    try:
        spec = nodes[node]['input']['required'][field]
        options = spec[1]['options'] if spec[0] == 'COMBO' else spec[0]
        if isinstance(options, list):
            return [v for v in options if valid_filename(v) and v != 'pixel_space']
    except (KeyError, IndexError, TypeError):
        pass
    return []


def installed_loras(nodes):
    # Return the loader's exact spelling (including Windows separators).
    files = choices(nodes, 'LoraLoaderModelOnly', 'lora_name')
    paths = {name.replace('\\', '/'): name for name in files}
    found = {}
    for key, entry in LORAS.items():
        filename = entry['filename']
        match = paths.get('Qwen 2.1/' + filename) or paths.get(filename)
        if match:
            found[key] = match
    return found


def describe(nodes):
    if not isinstance(nodes, dict) or not COMMON.issubset(nodes):
        raise ValueError('This port did not return a ComfyUI image workflow.')
    models = {key: choices(nodes, *pair) for key, pair in LOADERS.items()}
    missing = {group: sorted(required.difference(nodes)) for group, required in NODES.items()}
    if not MUSE_BINARY.is_file() or not (MUSE_BINARY.parent / 'ggml-cuda.dll').is_file():
        missing['text'].append('llama.cpp CUDA')
    return {'models': models, 'missing': missing, 'loras': installed_loras(nodes),
            'messages': 'LlamaCppMessages' in nodes,
            'ponyReferences': ('IPAdapterAdvanced' in nodes
                               and IP_MODEL in choices(nodes, 'IPAdapterModelLoader', 'ipadapter_file')
                               and CLIP_MODEL in choices(nodes, 'CLIPVisionLoader', 'clip_name')),
            'img2img': {'LoadImage', 'ImageScale', 'VAEEncode'}.issubset(nodes)}


def available(config, catalog, group):
    return (config[group + 'Enabled'] and not catalog['missing'][group]
            and all(config[k] in catalog['models'][k] for k in GROUPS[group]))
