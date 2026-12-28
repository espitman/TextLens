#!/bin/bash
set -euo pipefail
runtime_dir="${TEXTLENS_RUNTIME_DIR:-$HOME/Library/Application Support/textlens-downloader/runtime}"
mkdir -p "$runtime_dir"
python3 -m venv "$runtime_dir/python"
"$runtime_dir/python/bin/python" -m pip install 'yt-dlp[default,curl-cffi]==2026.7.4' 'bgutil-ytdlp-pot-provider==2.0.2'
if [ ! -d "$runtime_dir/pot-provider/.git" ]; then
  git clone --depth 1 --branch 2.0.2 https://github.com/Brainicism/bgutil-ytdlp-pot-provider.git "$runtime_dir/pot-provider"
fi
cd "$runtime_dir/pot-provider/server"
deno install --allow-scripts=npm:canvas --frozen

deno run --allow-env --allow-net --allow-ffi=./node_modules --allow-read --allow-write="$HOME/.cache/bgutil-ytdlp-pot-provider" src/generate_once.ts --version
touch "$runtime_dir/.provider-ready"
