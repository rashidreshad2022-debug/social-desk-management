#!/usr/bin/env bash
# Speech-to-text for Video Editing, on your own server (nothing leaves it): builds whisper.cpp and downloads one
# Whisper model into ./speech. Social Desk finds it there by itself; no setting is needed.
#   npm run speech:setup            -> the "small" model (466 MB): good for Persian, Dari, Pashto, Arabic and English
#   npm run speech:setup -- base    -> faster and smaller (142 MB), weaker for languages other than English
#   npm run speech:setup -- large-v3-turbo -> best quality (1.6 GB), needs a strong server
# Needs: git, cmake, a C++ compiler (apt-get install -y git cmake build-essential) and about 2 GB of free disk.
set -euo pipefail
MODEL="${1:-small}"
case "$MODEL" in tiny|base|small|medium|large-v3|large-v3-turbo|tiny.en|base.en|small.en) ;; *) echo "Unknown model: $MODEL"; exit 1 ;; esac
cd "$(dirname "$0")/.."
DIR="${SD_SPEECH_DIR:-speech}"
mkdir -p "$DIR"
if [ ! -x "$DIR/whisper-cli" ]; then
  [ -d "$DIR/whisper.cpp" ] || git clone --depth 1 --branch v1.9.6 https://github.com/ggml-org/whisper.cpp "$DIR/whisper.cpp"
  cmake -S "$DIR/whisper.cpp" -B "$DIR/whisper.cpp/build" -DCMAKE_BUILD_TYPE=Release -DWHISPER_BUILD_TESTS=OFF -DBUILD_SHARED_LIBS=OFF
  cmake --build "$DIR/whisper.cpp/build" -j "$(nproc 2>/dev/null || echo 2)" --target whisper-cli
  cp "$DIR/whisper.cpp/build/bin/whisper-cli" "$DIR/whisper-cli"
fi
if [ ! -s "$DIR/ggml-$MODEL.bin" ]; then
  curl -fL --retry 3 -o "$DIR/ggml-$MODEL.bin.part" "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-$MODEL.bin"
  mv "$DIR/ggml-$MODEL.bin.part" "$DIR/ggml-$MODEL.bin"
fi
echo "Speech-to-text is ready: $DIR/whisper-cli with ggml-$MODEL.bin. Restart Social Desk; Video Editing uses it by itself."
