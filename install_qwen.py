"""Download the three pinned native ComfyUI weights, verify, then publish."""
import hashlib
from pathlib import Path
import subprocess

BASE = Path(__file__).resolve().parent / 'ComfyUI/models'
OMNI = 'chatrlabs/Qwen-Image-2.1-Uncensored-Omni-Quantized/resolve/d0d74a2c0c902631e0865fc589d8ee4a6d52231a'
COMFY = 'Comfy-Org/Qwen-Image-2.1/resolve/aacf31a6d48e707f352ecba714cee0680da3479b'
FILES = [
    (OMNI, 'omni_v0.2/qwen-image-2.1-omni-v0.2-FP8-comfy.safetensors', 'diffusion_models',
     7116789419, '8e765da8e683daa6ab0406a9c4e5c5772abbd4528aab05a5320e5fc02f08b096'),
    (COMFY, 'text_encoders/qwen3vl_8b_int8_convrot.safetensors', 'text_encoders',
     9350798360, '8bfd0f6e12abf2d2d697ecc888e5e90b0d6741d6708f05799f53afa560452e8f'),
    (COMFY, 'vae/qwen_image_2.1_vae_bf16.safetensors', 'vae',
     675509688, 'bb21f7473051e1ac368515dd3f2e15cd44d7a11748ee8823e1ddca3e4876b7c9'),
]

def install(repo, source, folder, size, digest):
    dest = BASE / folder / Path(source).name
    dest.parent.mkdir(exist_ok=True)
    tmp = dest if dest.exists() else dest.with_suffix(dest.suffix + '.part')
    if tmp != dest and (not tmp.exists() or tmp.stat().st_size < size):
        print('Downloading', dest.name, flush=True)
        subprocess.run(['curl.exe', '-q', '-fsSL', '--proto', '=https', '--retry', '4',
                        '--speed-limit', '1024', '--speed-time', '90', '-C', '-',
                        '-o', str(tmp), f'https://huggingface.co/{repo}/{source}'], check=True)
    with tmp.open('rb') as f:
        if tmp.stat().st_size != size or hashlib.file_digest(f, 'sha256').hexdigest() != digest:
            raise ValueError(f'Verification failed: {tmp}')
    if tmp != dest:
        tmp.rename(dest)
    print('Verified', dest.name, flush=True)

if __name__ == '__main__':
    for entry in FILES:
        install(*entry)
