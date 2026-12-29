import io
import json
import sys
import unittest
from pathlib import Path
from PIL import Image, PngImagePlugin

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from image_export import EXPORT_FORMATS, export_image
from workflows import validate_snapshot

class SpriteExport(unittest.TestCase):
    def source(self):
        image=Image.new('RGB',(512,512),'red')
        image.paste((0,0,255),(256,0,512,512))
        metadata=PngImagePlugin.PngInfo();metadata.add_text('prompt',json.dumps({'seed':42}))
        output=io.BytesIO();image.save(output,format='PNG',pnginfo=metadata)
        return output.getvalue()
    def config(self,**patch):
        return validate_snapshot({'model':'pony','prompt':'One pixel-art knight','width':512,'height':512,**patch},{})
    def test_exact_48px_png_retains_metadata_and_adds_no_blended_colors(self):
        snapshot=self.config(outputWidth=48,outputHeight=48,exportFilter="nearest")
        with Image.open(io.BytesIO(export_image(self.source(),snapshot,99))) as image:
            self.assertEqual(image.size,(48,48))
            self.assertEqual(set(image.getdata()),{(255,0,0,255),(0,0,255,255)})
            self.assertEqual(json.loads(image.info['prompt']),{'seed':42})
            self.assertEqual(json.loads(image.info['frame'])['seed'],99)
    def test_custom_non_multiple_size_fits_without_distortion(self):
        with Image.open(io.BytesIO(export_image(self.source(),self.config(outputWidth=49,outputHeight=73),42))) as image:
            self.assertEqual(image.size,(49,73))
            self.assertEqual(image.getpixel((0,0))[3],0)
            self.assertEqual(image.getpixel((0,12))[3],255)
            self.assertEqual(image.getpixel((0,60))[3],255)
            self.assertEqual(image.getpixel((0,61))[3],0)
    def test_old_snapshot_defaults_to_original_output_size(self):
        config=self.config()
        self.assertEqual((config['outputWidth'],config['outputHeight']),(512,512))
    def test_formats_are_shared_by_both_models(self):
        for model in ('pony', 'qwen'):
            self.assertEqual(self.config(model=model)['exportFormat'], 'png')
            self.assertEqual(self.config(model=model)['exportFilter'], 'lanczos')
            for fmt in EXPORT_FORMATS:
                self.assertEqual(self.config(model=model, exportFormat=fmt)['exportFormat'], fmt)
            for invalid in ('svg', 'exe', '', None, [], 'png/../jpeg'):
                with self.assertRaises(ValueError):
                    self.config(model=model, exportFormat=invalid)

    def test_original_size_retains_exact_pixels(self):
        source = self.source()
        with Image.open(io.BytesIO(source)) as original:
            for mode in ('nearest', 'lanczos'):
                data = export_image(source, self.config(exportFilter=mode, exportFormat='jpeg'), 78)
                with Image.open(io.BytesIO(data)) as result:
                    self.assertEqual(result.convert('RGB').tobytes(),original.tobytes())
                    self.assertEqual(json.loads(result.info['frame'])['exportFormat'],'jpeg')
                    self.assertEqual(result.format, 'PNG')

    def test_output_validation_rejects_invalid_sizes(self):
        for value in (0,47,4097,48.5,True,'48',None):
            with self.assertRaises(ValueError):self.config(outputWidth=value,outputHeight=48)
        with self.assertRaises(ValueError):self.config(exportFilter='unknown')
    def test_sheet_canvases_are_supported(self):
        self.assertEqual(self.config(width=1024,height=256,outputWidth=192,outputHeight=48)['outputWidth'],192)

if __name__=='__main__':unittest.main()
