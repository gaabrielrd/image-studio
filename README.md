# Frame

Frame is a local image and chat studio for Windows. Write prompts for Qwen Image 2.1 or Pony V6 XL, combine LoRAs with independent strengths, and save a recipe to use again. English is the default language. Brazilian Portuguese is available in **Settings**.

The React interface and Python API run together on [127.0.0.1:8192](http://127.0.0.1:8192/). ComfyUI runs the image workflows. An optional llama.cpp server powers chat and prompt refinement. The repository includes sample presets and LoRA previews. Supply your own model files and engine installations.

## Start the studio

Install Python 3.12 and Node.js 24. From the repository root in PowerShell, run the following commands.

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
npm ci --prefix studio
npm run build --prefix studio
.\.venv\Scripts\python.exe studio\server.py
```

Open [Frame](http://127.0.0.1:8192/) and go to **Settings**. You can inspect the interface while the engine is offline. Keep the terminal open and use Ctrl+C to stop the server.

## Connect an engine

1. Start [ComfyUI](https://github.com/Comfy-Org/ComfyUI) locally. In Frame, set its port (default 8188), test the connection and choose the installed model files. Disable unused workflows. Save the settings.
2. For **Qwen Image 2.1**, select a compatible diffusion model, encoder and VAE. The workflow requires TextEncodeQwenImage21 and QwenImage21Cache. For **Pony**, choose an SDXL checkpoint and VAE. [IPAdapter Plus](https://github.com/cubiq/ComfyUI_IPAdapter_plus) is optional for Pony references.
3. Open **Create**, enter a prompt and generate one image. Choose **LoRAs** to preview the ten Qwen styles and adjust each selected strength. The [catalog](studio/qwen-loras.json) records the source version IDs, preview URLs, filenames and SHA-256 checksums. Example images come from the corresponding Civitai model galleries and remain attributed to their respective creators.

For automatic startup, install ComfyUI with its dependencies in the same virtual environment under the ComfyUI directory at the repository root. Use **Start-Frame.cmd** after building. **Stop-Frame.cmd** stops Frame only. If your engine runs separately, disable automatic startup and manage its model files in its own installation.

## Optional downloads

The installer scripts target the ComfyUI/models directory in this checkout. Review the model cards and licenses before downloading. The following steps are independent.

- **Install-Frame-LoRAs.cmd** checks Downloads for matching files. It can request a Civitai API key for missing files in a hidden local prompt. To stay offline, run the virtual environment's Python with **studio/install_loras.py --local-only**. For another ComfyUI installation, copy verified files into its models/loras/Qwen 2.1 folder.
- **install_qwen.py** downloads and verifies the default Qwen diffusion model, text encoder and VAE (about 17 GB). Run it with the virtual environment's Python after installing ComfyUI.
- **install_muse.py** downloads the optional GGUF (about 8.7 GB). Chat also requires [comfyui-llamacpp](https://github.com/Setmaster/comfyui-llamacpp) and a compatible [llama.cpp](https://github.com/ggml-org/llama.cpp) runtime with llama-server.exe and its libraries under llm/runtime-cuda.

## Development

With the project virtual environment active, run **npm run validate --prefix studio** to test JavaScript, build the interface and run the Python tests. The default suite uses temporary libraries and requires no GPU. See the [studio guide](studio/README.md) for browser checks, live inference tests, reference images and backup instructions.

Keep studio/data private. It stores local settings, drafts, conversations, history and images. Back it up with Frame stopped. Generated PNG files can include prompts and workflow metadata.
