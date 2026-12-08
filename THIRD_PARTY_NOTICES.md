# Third-party notices

StarTide is proprietary software; its source code is not published. This file lists the third-party open-source components it uses.

The full list of bundled components with their complete license texts is generated at build time by
`scripts/gen-licenses.mjs` into `public/licenses.json`, and shown in the app under 「我的 → 开源许可」.
It covers every package in the production npm dependency tree (React, Capacitor, KaTeX, react-markdown /
remark / rehype, pdf.js, mammoth, lucide, …) plus the native libraries and models below.
License texts that are not shipped inside an npm package are kept in `licenses/`.

## Native libraries and models

| Component | License | Source |
|---|---|---|
| Capacitor Android 8.6.0 | MIT | https://github.com/ionic-team/capacitor |
| OkHttp / Okio 4.12.0 | Apache-2.0 | https://github.com/square/okhttp |
| Kotlin standard library | Apache-2.0 | https://github.com/JetBrains/kotlin |
| AndroidX | Apache-2.0 | https://developer.android.com/jetpack/androidx |
| sherpa-onnx 2.0.1 (AAR) | Apache-2.0 | https://github.com/k2-fsa/sherpa-onnx |
| ONNX Runtime (inside the sherpa-onnx AAR) | MIT | https://github.com/microsoft/onnxruntime |
| SenseVoice Small int8 (2024-07-17) | Apache-2.0 per the ModelScope model card (iic/SenseVoiceSmall); the GitHub project also refers to the FunASR Model License | https://github.com/FunAudioLLM/SenseVoice |
| Silero VAD | MIT | https://github.com/snakers4/silero-vad |
| Pyodide 314.0.7 (unmodified) | MPL-2.0 — source at https://github.com/pyodide/pyodide | https://pyodide.org |
| CPython (inside Pyodide) | PSF-2.0 | https://www.python.org |
| NumPy 2.4.6 (Pyodide wheel) | BSD-3-Clause | https://numpy.org |
| LobeHub Icons 1.102.0 (16 brand SVGs in `src/brand/`) | MIT — logos remain trademarks of their owners | https://github.com/lobehub/lobe-icons |

Dual-licensed npm packages (e.g. jszip: MIT OR GPL-3.0-or-later) are used under MIT.

Speech model assets were downloaded from https://github.com/k2-fsa/sherpa-onnx/releases and verified against
the SHA-256 digests GitHub publishes; see `design/speech-model.json`.
