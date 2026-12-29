"""Keep a lossless Frame master. Encode alternate formats only for download."""
import io
import json
from PIL import Image, PngImagePlugin

# Both image pipelines produce pixels. The installed Pillow encoders determine
# which download formats are available, independently of ComfyUI's connection.
Image.init()
EXPORT_FORMATS = tuple(fmt for fmt in ('png', 'jpeg', 'webp', 'avif') if fmt.upper() in Image.SAVE)

def encode_download(path, fmt):
    if fmt == 'png':
        return path.read_bytes()
    if fmt not in EXPORT_FORMATS:
        raise ValueError('This export format is unavailable.')
    with Image.open(path) as source:
        image = source.convert('RGBA')
    image.info.clear()
    result = io.BytesIO()
    if fmt == 'jpeg':
        background = Image.new('RGB', image.size, 'white')
        background.paste(image, mask=image.getchannel('A'))
        background.save(result, format='JPEG', quality=95, subsampling=0)
    elif fmt == 'webp':
        image.save(result, format='WEBP', lossless=True, exact=True)
    elif fmt == 'avif':
        image.save(result, format='AVIF', quality=90, speed=6, subsampling='4:4:4', max_threads=4)
    return result.getvalue()


def export_image(content, snapshot, seed):
    width = snapshot.get('outputWidth', snapshot['width'])
    height = snapshot.get('outputHeight', snapshot['height'])
    with Image.open(io.BytesIO(content)) as source:
        source.load()
        mode = snapshot.get('exportFilter', 'lanczos')
        resample = Image.Resampling.NEAREST if mode == 'nearest' else Image.Resampling.LANCZOS
        # Fit without stretching/cropping; any unused canvas becomes transparent padding.
        ratio = min(width / source.width, height / source.height)
        size = (max(1, min(width, round(source.width * ratio))), max(1, min(height, round(source.height * ratio))))
        canvas = source.convert('RGBA')
        if size != canvas.size:
            canvas = canvas.resize(size, resample=resample)
        if size != (width, height):
            padded = Image.new('RGBA', (width, height), (0, 0, 0, 0))
            padded.paste(canvas, ((width - size[0]) // 2, (height - size[1]) // 2))
            canvas = padded
        metadata = PngImagePlugin.PngInfo()
        for key, value in source.info.items():
            if isinstance(value, str):
                metadata.add_text(key, value)
        metadata.add_text('frame', json.dumps({**snapshot, 'seed': seed, 'exportFit': 'contain'}))
        result = io.BytesIO()
        canvas.save(result, format='PNG', pnginfo=metadata)
        return result.getvalue()
