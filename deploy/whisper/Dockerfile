# AicserAI speech (optional): speech to text with Whisper (large-v3-turbo) + Moonshine live preview on CPU,
# optional Khmer ASR, and text to speech with Piper TTS (default, lightweight CPU) + optional VoxCPM2 for Khmer.
# Start with `make ee-voice` (STT + Piper TTS) or `make -C deploy aicser-ai-speech-up` (Khmer + VoxCPM2).
#
# Build arguments:
#   KHMER_ASR=Thareah/Tha-ASR   a Whisper fine-tune for Khmer (Transformers format, MIT), converted here to the
#                               CTranslate2 format faster-whisper reads; the converter stays in the build stage
#   KHMER_KRAMA=1               Krama Khmer ASR (aicser-llm-kh, khmer/): the best Khmer recogniser measured (CER 6.9% vs
#                               ~90% for Whisper); adds CPU PyTorch. Turn on with KHMER_ENGINE=krama at run time.
#   WITH_TTS=1                  VoxCPM2 text to speech for Khmer (Apache-2.0; adds PyTorch, ~1 GB).
#                               Piper TTS is always included for lightweight CPU TTS.
#   TORCH_INDEX=https://download.pytorch.org/whl/cpu   (or a CUDA index for a GPU host)
ARG KHMER_ASR=""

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
ARG TORCH_INDEX=https://download.pytorch.org/whl/cpu

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    HF_HOME=/models

WORKDIR /app
COPY requirements.txt requirements-tts.txt requirements-khmer.txt ./
RUN pip install --no-cache-dir -r requirements.txt \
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
COPY app.py ./
COPY khmer ./khmer

USER whisper
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD python -c "import os, urllib.request; urllib.request.urlopen('http://localhost:%s/health' % os.getenv('PORT', '8000'), timeout=3)"
# WHISPER_HOST=:: listens on IPv6 too (Railway's private network); PORT is set by some hosts.
ENV WHISPER_HOST=0.0.0.0
CMD ["sh", "-c", "exec uvicorn app:app --host \"$WHISPER_HOST\" --port \"${PORT:-8000}\" --workers 1"]
