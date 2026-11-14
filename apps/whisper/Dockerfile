FROM python:3.11-slim-bookworm

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 WHISPER_MODEL=small WHISPER_MODEL_DIR=/models

RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates libgomp1 \
    && rm -rf /var/lib/apt/lists/* \
    && pip install --no-cache-dir faster-whisper==1.2.1

WORKDIR /app
COPY apps/whisper/service.py /app/service.py
EXPOSE 9000
CMD ["python", "service.py"]
