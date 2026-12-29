"""Launch Frame and start ComfyUI only when it isn't already listening."""
import os
import subprocess
import sys
import time
import urllib.request
import webbrowser
from runtime_settings import read_settings
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent

def online(port):
    try:
        urllib.request.urlopen(f'http://127.0.0.1:{port}/', timeout=2).close()
        return True
    except Exception:
        return False

if not (HERE / 'dist/index.html').exists():
    raise SystemExit('Frontend build is missing. Run npm install and npm run build in studio first.')
settings = read_settings(HERE / 'data')
port = settings['comfyPort']
if settings['autoStart'] and not online(port):
    env = {**os.environ, 'HF_HUB_OFFLINE': '1', 'HF_HUB_DISABLE_TELEMETRY': '1', 'DO_NOT_TRACK': '1'}
    log = (ROOT / 'comfyui-frame.log').open('a', encoding='utf-8')
    subprocess.Popen([sys.executable, 'main.py', '--listen', '127.0.0.1', '--port', str(port), '--offline', '--reserve-vram', '1', '--preview-method', 'auto', '--disable-product-tips'], cwd=ROOT / 'ComfyUI', env=env, stdout=log, stderr=subprocess.STDOUT, creationflags=subprocess.CREATE_NO_WINDOW)
if not online(8192):
    log = (HERE / 'frame.log').open('a', encoding='utf-8')
    subprocess.Popen([sys.executable, str(HERE / 'server.py')], cwd=ROOT, stdout=log, stderr=subprocess.STDOUT, creationflags=subprocess.CREATE_NO_WINDOW)
    for _ in range(60):
        if online(8192):
            break
        time.sleep(.5)
webbrowser.open('http://127.0.0.1:8192')
print('Frame: http://127.0.0.1:8192')
print('Frame and ComfyUI run locally in the background. Closing this launcher does not stop them.')
