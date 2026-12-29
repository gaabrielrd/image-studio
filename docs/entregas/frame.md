# Frame initial publication

The Windows studio replaces the template demonstration. Its React build is served locally by the Python API. The CI workflow checks the build and unit tests. A static GitHub Pages deployment cannot run the local Python and ComfyUI services.

The release contains the app, launchers, stock presets, model configuration defaults, optional installers and ten Qwen LoRA gallery previews. Personal libraries, credentials, machine-specific settings, model weights, executables and generated output stay local.

## Local checks

- Installed frontend dependencies from the lockfile and built the production client.
- Passed 13 JavaScript and 60 Python tests, plus the desktop browser suite.
- Tested settings in temporary libraries with the text runtime available and absent. The image-only scenario explicitly disables the unavailable text group before saving.
- Verified all ten Qwen LoRA choices, initial weights and reset controls against a local ComfyUI catalog. Actual inference is an optional local test and requires installed models.
