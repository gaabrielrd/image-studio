# Frame · local image studio

Select **Qwen Image 2.1 Omni** for natural-language prompts or **Pony V6 XL** for tags. Open **Assistant** to refine a prompt with the selected GGUF model (Muse Glimmer 1.5 30B IQ2_XS by default). Check the suggestion before applying it. See [setup](../README.md).

**Chats** is a separate text chat with no system prompt. It keeps up to six recent exchanges in context and saves the full conversation locally. **Performance** tracks per-turn phases and token counters. The shared CUDA runtime stays loaded for subsequent text requests. Frame releases it before image generation and evicts ComfyUI image models on the next text load.

New generations export at their original canvas resolution by default. The former automatic 96 × 96 export was removed; loading an old 96 × 96 draft or recipe now selects native resolution. Other custom export sizes remain available in **Format and export** by clicking the canvas dimensions.

Open **http://127.0.0.1:8192/**. Next time, double-click `Start-Frame.cmd`. The launcher starts the local frontend service and, by default, starts ComfyUI if it is offline on the configured port. Both listen on loopback only. Closing the launcher window leaves them running.

## Settings

Frame opens in English even when the browser uses another language. Choose **Settings** in the sidebar or the gear on a narrow screen. **Language** switches immediately between English and Brazilian Portuguese and stays in that browser for this site. Prompts, messages, custom names and stored presets keep their original content.

**Test connection** reads the installed model list from the local ComfyUI server without running inference. The default port is 8188. To move to an unused port, enable **Start ComfyUI with Frame**, test that port, choose **Save offline** and open `Start-Frame.cmd`. This does not stop an existing ComfyUI on another port. Frame itself stays at 127.0.0.1:8192.

- **Image models** controls the workflows offered in Create. Choose a Pony-compatible SDXL checkpoint and VAE or the Qwen Image 2.1 diffusion model, text encoder and VAE. Keep at least one workflow enabled. The lists come from ComfyUI loaders. Check that the selected files work together before generating.
- **Text model** controls the GGUF shared by Chats and Assistant. The ComfyUI llama.cpp extension starts the local runtime on demand (default port 8191). Choose the GPU layer count and CPU threads here. Disable this group for image-only use.
- **Save changes** writes `studio/data/engine.json` for this installation when the queue is idle. Other tabs see the new settings on their next refresh. New batches record the image files used in Batch details. Reusing an old batch uses the currently configured files for its workflow.

The panel uses installed models only. It does not download weights, install nodes or check weight compatibility. For the browser integration check, run `../.venv/Scripts/python.exe tests/check_settings.py` from `studio` after building, with playwright-core available and the default ComfyUI running. It uses temporary data and does not queue a generation.

## Qwen 2.1 LoRAs

Open **Create** and choose **LoRAs**. Switch to Qwen if prompted. Select several thumbnails to combine styles. The magnifier shows the uncropped Civitai example, which illustrates the style and may use different weights or settings from your generation. Click the trigger word to add it to the prompt if needed.

Each slider runs from 0 (off) through 1 (full weight) to 2. Use the arrow keys for 0.01 increments. Reset restores the suggested starting weight. When the Qwen 2.1 author provides a range, Frame starts inside it. The strength hint identifies author guidance, tested weights and Frame defaults separately. Existing recipe weights stay unchanged. Start low when combining styles. Model-only loaders run in selection order before the Qwen cache. Pony ignores the Qwen stack. Recipes, submitted batches and PNG metadata preserve the selection and weights.

The ten catalog entries in `studio/qwen-loras.json` use the Qwen 2.1 versions. The thumbnails live in `studio/public/loras`. Frame enables a style only when ComfyUI advertises its file in `models/loras/Qwen 2.1` or the top-level LoRA folder.

Run `Install-Frame-LoRAs.cmd` from the repository root. It verifies existing files, imports exact filenames from Downloads and optionally asks for a Civitai API key in a hidden local prompt for missing files. The key stays in that process. Never paste it in a chat. Use `studio/install_loras.py --local-only` to skip the network. The installer verifies file size, SHA-256 and the safetensors structure before publishing each file. The model list refreshes automatically within about 10 seconds.

For optional integration tests, set `FRAME_TEST_LORAS=1` before running `tests/check_settings.py` with mikkoani and Xianxia installed. Use FRAME_TEST_LORAS=all to check all ten defaults, sliders and reset actions. Run `tests/check_local_models.py loras` to queue a real small test image using both styles and check the embedded graph. This uses the local GPU and a temporary library.

### Style sources

Each bundled preview is named after its Civitai version. Open the version page for creator information, usage terms and additional examples.

| Style | Initial strength | Civitai version |
| --- | --- | --- |
| Planetary | 0.80 | [3521160](https://civitai.com/models/3086299?modelVersionId=3521160) |
| GPT-Image-2 Anime | 0.50 | [3360462](https://civitai.com/models/2736538?modelVersionId=3360462) |
| Cinematic Painterly | 0.80 | [3362874](https://civitai.com/models/2967890?modelVersionId=3362874) |
| Dark Ghibli Fairytales | 0.65 | [3424136](https://civitai.com/models/1349631?modelVersionId=3424136) |
| mikkoani Style | 0.70 | [3400689](https://civitai.com/models/2470371?modelVersionId=3400689) |
| Xianxia Fantasy | 0.50 | [3377871](https://civitai.com/models/2979853?modelVersionId=3377871) |
| Classic Anime | 0.65 | [3425643](https://civitai.com/models/3017501?modelVersionId=3425643) |
| Visual Novel Backgrounds | 0.65 | [3350056](https://civitai.com/models/2557827?modelVersionId=3350056) |
| Sabikaze | 1.00 | [3460073](https://civitai.com/models/3043848?modelVersionId=3460073) |
| Metal OVA | 0.65 | [3448922](https://civitai.com/models/3031381?modelVersionId=3448922) |

## Desktop workspace

Frame uses a dark blue workspace with navigation and recipe shortcuts on the left. The editor stays above the results. The shell and base controls live in `src/glass.css` and `src/style.css`. The React views are split across Composer, Settings, Results and Library. The current layout targets desktop windows.

## Daily workflow

### Pixel art, sprites, and output sizes

The current library contains 32 pixel-art presets across characters, clothing, poses, **Animations**, scenery/tiles, lighting, and styles. Animation presets describe idle, walking, running, attack, hit, and defeat frames in sprite sheets. They guide a still-image model: inspect the actual frame count, spacing, silhouettes, and character consistency before slicing or animating a sheet in a game engine. Seamless tile prompts also require checking their edges.

**Generation canvas** controls the model's working resolution. **Output size** controls the exact download dimensions. Choose 48 × 48, 64 × 64, 128 × 128 and larger sizes, or **Custom size** with integer dimensions from 48 to 4096 px per side. Working canvases also include 1024 × 512 and 1024 × 256 for sheets/strips. Keep the generation and export aspect ratios equal when possible.

**Format and export** offers PNG, JPEG, lossless WebP and AVIF when their encoders are installed. Both models use the same formats. PNG retains the generation metadata. Frame keeps that PNG for display, reuse and conversion. Click a result to download it in a different format without rerunning the model. JPEG uses white for transparent pixels and padding. WebP and AVIF retain transparency.

The resize selector appears only for different dimensions. Lanczos is the default. Choose nearest neighbor for hard pixel edges. The image fits without stretching or cropping. Original ComfyUI outputs remain in `ComfyUI/output/Frame`.

### Presets added in code

Save `studio/seed-presets.json` and Frame reloads its presets automatically on the next library/status request. The open React UI checks approximately every 1.8 seconds; a server restart or page reload is not required after this update is activated. The file accepts a JSON array, one JSON object, or pasted objects separated by commas/newlines. Each preset needs a unique `id`, `name`, a supported `category`, and optional `pony`, `qwen`, `source` (thumbnail path), `imageId`, or `archived` fields.

New IDs are added to the saved library. For existing IDs, fields changed in code are updated; fields unchanged in code retain their UI edits. Other presets and recipes remain intact. Removing an entry from the file does not delete its saved preset; use Archive in the UI. Invalid or incomplete JSON leaves the last valid library in place and displays an error that clears after the file is corrected. An empty list is `[]`.

### In the interface

- **Create** keeps the idea, image model, canvas, and quantity together. Generate queues a frozen snapshot, keeps the editor open, and brings the execution region into view. Results appear one image at a time. Further edits prepare another generation.
- **Add preset** opens the searchable picker without leaving the draft. Escape closes it and returns focus to the opener.
- **Final prompt** displays the assembled text. Choose **Edit manually** to edit it in the main field. Manual text is preserved per model and is the text sent to the queue. **Rebuild with presets** switches back to the draft idea and current presets. Use **Undo rebuild** to recover the previous manual text before leaving the composer.
- **Adjustments** contains steps, CFG, and fixed or randomized seeds. Click the canvas dimensions to select the generation size, download format, dimensions and optional export scaling. The four quantity buttons select 1, 2, 4 or 6 images.
- **References**, **Assistant**, **Avoid** and **Save recipe** open one panel at a time. Select **Use for this generation** for each uploaded reference. Changing models disables incompatible references. Review assistant suggestions before applying them.
- **History** shows a single result centered or multiple images in a grid. Select two to compare. Use **Batch details** to inspect the submitted settings or reuse a snapshot. Favorite, download, reuse and image reference actions are available directly on results and in the full-size viewer. Use **Remove batch** to remove a finished, failed or cancelled batch. For multiple images, the trash button beside each result removes just that image. Confirming **Delete from disk** permanently deletes the selected outputs, thumbnails, original ComfyUI files and matching Frame input copies, and removes favorite marks. Links to deleted assets are detached from drafts, recipes and presets. Previous batches retain the submitted configuration and show unavailable references as deleted. Files already downloaded elsewhere are unaffected. Active jobs and images in use by those jobs are protected.
- **Library** separates **Presets** from **Recipes**. Use the category filters and search to find a preset, click its row to toggle selection and use the adjacent menu to edit or archive it. Code-based preset reloads are unchanged.
- A queue indicator remains available in every destination and expands to show active tasks, waiting positions, links to batches, and cancellation controls. Queued tasks cancel immediately; running tasks stop after their current image. Failures retain completed images and offer preparation of an explicit retry.


Both models support negative prompts. Qwen uses CFG 5 and Pony uses CFG 7 by default.

## Reference guidance

Upload a PNG, JPEG, or WebP (maximum 20 MB and 24 megapixels), then explicitly enable its checkbox. Images are saved locally and copied to the local ComfyUI input directory for generation. Removing a reference from the builder does not erase the image from older recipes or batches.

| Model | Method | Meaning |
| --- | --- | --- |
| Pony | Appearance · IPAdapter Plus SDXL, linear | General character features/content. Not guaranteed identity. |
| Pony | Style · IPAdapter style transfer | Emphasizes visual style, color, and texture. |
| Pony | Pose & composition · IPAdapter composition | Broad arrangement and composition. **Not exact skeleton/OpenPose control.** |
| Pony / Qwen | Image-to-image · VAE latent initialization | One starting image; higher influence retains more of its overall content and allows less change. |

The three Pony IPAdapter references can be combined. Image-to-image is an alternative used alone. Enabling it disables the other reference types, and vice versa. Switching image model disables incompatible references; it never silently maps a style-only control to image-to-image.

Qwen currently has **one image-to-image reference**, rather than independent appearance/style/pose adapters. Exact pose following and face identity matching require additional models and are not implemented or claimed here. Influence is not a similarity score, and all reference methods can affect other visual attributes.

Sources: [IPAdapter installation](https://github.com/cubiq/ComfyUI_IPAdapter_plus), [IPAdapter node behavior](https://github.com/cubiq/ComfyUI_IPAdapter_plus/blob/main/NODES.md), [published weights](https://huggingface.co/h94/IP-Adapter).

## Resources, queue, and recovery

- Start with 768 × 768, one image, 25 Pony steps or 35 Qwen steps. A 512px/4–6-step run is a functional smoke test, not a quality preset.
- The bundled launcher reserves 1 GB of VRAM. Large canvases and reference encoders cost additional memory. First loads can be very slow when other apps leave little RAM free.
- Image batches and text tasks share Frame's serial queue. ComfyUI still also accepts tasks from its own UI. Frame does not change or interrupt unrelated ComfyUI jobs.
- **Stop after current image** lets an active image finish, then skips the remaining images. Queued batches can be cancelled immediately. Completed images remain available.
- Failed tasks are not automatically retried. Restarting Frame marks a running task as interrupted and retains images it already copied. A ComfyUI task that was running may still finish in `ComfyUI/output/Frame`; inspect ComfyUI before submitting a replacement. Pending Frame tasks resume in queue order.

## Files and backups

- `studio/data/frame.sqlite3`: presets, recipes, draft, favorites, task snapshots, history.
- `studio/data/images/`: uploaded references, copied outputs, and thumbnails. Generated PNG metadata is retained.
- `ComfyUI/output/Frame/`: original ComfyUI generation outputs, grouped by Frame batch ID.
- `studio/frame.log`: launcher-started service log. `comfyui-frame.log`: launcher-started ComfyUI log.

Back up the **whole `studio/data` directory** with Frame stopped, including any SQLite sidecar files.

Run `Stop-Frame.cmd` to stop only Frame's service. It does not stop ComfyUI or other applications. For an explicit foreground server, use the command below and stop it with Ctrl+C.

## Development

```powershell
cd studio
npm ci
npm run build
npm test
..\.venv\Scripts\python.exe -m unittest discover -s tests -p 'test_*.py' -v
..\.venv\Scripts\python.exe server.py
```

For a desktop UI regression check after building, run `node tests/desktop.cjs` with `playwright-core` on the Node module path and a matching Chromium installed. The test serves the local build through browser interception and simulates API and media responses, including the generation queue. It never calls the running Frame service.

For hot reload, run `npm run dev` in a second console and open 127.0.0.1:5173. Vite proxies API/media calls to 8192. Production serves the built React files and API from the single 8192 service. Backend dependencies (`aiohttp`, Pillow) already exist in the image environment; no second Python environment is required.

There are no cloud generation calls or frontend secrets. The service rejects non-loopback hosts and foreign browser origins, validates uploaded images and generation settings, and serves media through stored identifiers rather than arbitrary paths.
