"""Private speech-to-text service for timeline subtitles."""

import base64
import json
import os
import tempfile
import threading
import traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from faster_whisper import WhisperModel


model = WhisperModel(
    os.getenv("WHISPER_MODEL", "small"),
    device="cpu",
    compute_type="int8",
    download_root=os.getenv("WHISPER_MODEL_DIR", "/models"),
)
model_lock = threading.Lock()
MAX_BODY_BYTES = 32 * 1024 * 1024


class Handler(BaseHTTPRequestHandler):
    def respond(self, status, payload):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/health":
            self.respond(200, {"status": "ready"})
        else:
            self.respond(404, {"error": "Not found"})

    def do_POST(self):
        if self.path != "/transcribe":
            self.respond(404, {"error": "Not found"})
            return
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if size <= 0 or size > MAX_BODY_BYTES:
                self.respond(413, {"error": "Audio request is too large"})
                return
            body = json.loads(self.rfile.read(size))
            script_dialogue = body.get("scriptDialogue", "")
            if not isinstance(script_dialogue, str) or len(script_dialogue) > 1200:
                raise ValueError("Invalid script dialogue")
            audio = base64.b64decode(body["audioBase64"], validate=True)
            if not audio or len(audio) > 20 * 1024 * 1024:
                self.respond(413, {"error": "Audio file is too large"})
                return
            with tempfile.NamedTemporaryFile(suffix=".wav") as file:
                file.write(audio)
                file.flush()
                with model_lock:
                    segments, info = model.transcribe(
                        file.name,
                        task="transcribe",
                        word_timestamps=True,
                        vad_filter=True,
                        condition_on_previous_text=False,
                        initial_prompt=script_dialogue or None,
                    )
                    words = [
                        {"start": word.start, "end": word.end, "word": word.word}
                        for segment in segments
                        for word in (segment.words or [])
                    ]
            self.respond(200, {"words": words, "language": info.language})
        except (ValueError, KeyError, TypeError):
            self.respond(400, {"error": "Invalid audio request"})
        except Exception:
            traceback.print_exc()
            self.respond(500, {"error": "Speech recognition failed"})


if __name__ == "__main__":
    ThreadingHTTPServer(("0.0.0.0", 9000), Handler).serve_forever()
