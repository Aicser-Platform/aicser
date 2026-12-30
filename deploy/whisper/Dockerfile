# AicserAI speech (optional): speech to text with TinyASR (about 75 languages, Khmer and English included, CPU, ~30 MB a
# language pack) and text to speech with Piper TTS (lightweight CPU), plus optional engines below.
# Start with `make ee-voice` (STT + Piper TTS) or `make -C deploy aicser-ai-speech-up` (Khmer + VoxCPM2).
#
# Build arguments:
#   TINYASR_PACKS=en-km         language packs built into the image (checked by SHA-256; space-separated, "" for none):
#                               no download at run time, also air-gapped. Others download on first use unless
#                               TINYASR_DOWNLOAD=0.
#   WITH_WHISPER=1              Whisper (large-v3-turbo) + Moonshine, for languages TinyASR doesn't have
#   KHMER_ASR=Thareah/Tha-ASR   a Whisper fine-tune for Khmer (needs WITH_WHISPER=1), converted at build time
#   KHMER_KRAMA=1               Krama Khmer ASR (aicser-llm-kh, khmer/); adds CPU PyTorch. KHMER_ENGINE=krama at run time.
#   WITH_TTS=1                  VoxCPM2 text to speech for Khmer (Apache-2.0; adds PyTorch, ~1 GB).
#   TORCH_INDEX=https://download.pytorch.org/whl/cpu   (or a CUDA index for a GPU host)
ARG KHMER_ASR=""

FROM rust:1.95-slim-bookworm AS tinyasr
WORKDIR /src
COPY tinyasr-src ./
RUN cargo rustc --release --lib --features c-api --crate-type cdylib && cp target/release/libtinyasr.so /libtinyasr.so

FROM python:3.11-slim-bookworm AS khmer
ARG KHMER_ASR
ENV PIP_NO_CACHE_DIR=1 HF_HOME=/tmp/hf
RUN mkdir -p /out && if [ -n "$KHMER_ASR" ]; then \
      pip install --index-url https://download.pytorch.org/whl/cpu torch \
   && pip install "ctranslate2>=4.4" "transformers>=4.44" sentencepiece \
   && ct2-transformers-converter --model "$KHMER_ASR" --output_dir /out/khmer-asr \
        --copy_files tokenizer.json preprocessor_config.json --quantization float32 \
   && echo "$KHMER_ASR" > /out/khmer-asr/SOURCE ; fi

FROM python:3.11-slim-bookworm
ARG KHMER_ASR
ARG WITH_TTS=0
ARG KHMER_KRAMA=0
ARG WITH_WHISPER=0
ARG TINYASR_PACKS=en-km
ARG TORCH_INDEX=https://download.pytorch.org/whl/cpu

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    HF_HOME=/models

WORKDIR /app
COPY requirements.txt requirements-whisper.txt requirements-tts.txt requirements-khmer.txt ./
RUN pip install --no-cache-dir -r requirements.txt \
 && if [ "$WITH_WHISPER" = "1" ] || [ -n "$KHMER_ASR" ]; then pip install --no-cache-dir -r requirements-whisper.txt ; fi \
 && if [ "$WITH_TTS" = "1" ]; then \
      pip install --no-cache-dir --index-url "$TORCH_INDEX" torch torchaudio \
   && pip install --no-cache-dir -r requirements-tts.txt ; fi \
 && if [ "$KHMER_KRAMA" = "1" ]; then \
      pip install --no-cache-dir --index-url "$TORCH_INDEX" torch \
   && pip install --no-cache-dir -r requirements-khmer.txt ; fi \
 && useradd --create-home --uid 10001 whisper \
 && mkdir -p /models && chown whisper:whisper /models
COPY --from=khmer /out /opt/aicser-ai
# The converted Khmer model, when one was built in; empty otherwise (Whisper alone).
ENV KHMER_MODEL=${KHMER_ASR:+/opt/aicser-ai/khmer-asr}
COPY --from=tinyasr /libtinyasr.so /usr/local/lib/libtinyasr.so
COPY tinyasr_engine.py ./
RUN if [ -n "$TINYASR_PACKS" ]; then python tinyasr_engine.py /opt/tinyasr $TINYASR_PACKS ; fi
COPY app.py ./
COPY khmer ./khmer

USER whisper
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD python -c "import os, urllib.request; urllib.request.urlopen('http://localhost:%s/health' % os.getenv('PORT', '8000'), timeout=3)"
# WHISPER_HOST=:: listens on IPv6 too (Railway's private network); PORT is set by some hosts.
ENV WHISPER_HOST=0.0.0.0
CMD ["sh", "-c", "exec uvicorn app:app --host \"$WHISPER_HOST\" --port \"${PORT:-8000}\" --workers 1"]
