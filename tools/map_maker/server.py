"""Local server for the Benjamin's Tears map maker.

Serves the map maker web app and a tiny save/load API backed by a JSON
file on disk, so Claude Code can read the same file the browser writes to.

Run:
  python3 tools/map_maker/server.py [port]

Then open http://127.0.0.1:<port> in a browser. Defaults to port 8765.
"""

from __future__ import annotations

import json
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
WEB_DIR = ROOT / "web"
EXPORTS_DIR = ROOT / "exports"
MAP_FILE = EXPORTS_DIR / "current_map.json"

DEFAULT_PORT = 8765

CONTENT_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
}


class MapMakerHandler(BaseHTTPRequestHandler):
    def log_message(self, fmt: str, *args) -> None:
        print(f"[map maker] {self.address_string()} - {fmt % args}")

    def do_GET(self) -> None:
        if self.path == "/api/load":
            self._handle_load()
            return
        self._serve_static()

    def do_POST(self) -> None:
        if self.path == "/api/save":
            self._handle_save()
            return
        self.send_error(404, "Not found")

    def _handle_load(self) -> None:
        if MAP_FILE.exists():
            body = MAP_FILE.read_bytes()
        else:
            body = b"{}"
        self._respond(200, body, "application/json; charset=utf-8")

    def _handle_save(self) -> None:
        length = int(self.headers.get("Content-Length", 0))
        raw = self.rfile.read(length)
        try:
            data = json.loads(raw)
        except json.JSONDecodeError as exc:
            self._respond(400, f"Invalid JSON: {exc}".encode(), "text/plain")
            return

        EXPORTS_DIR.mkdir(parents=True, exist_ok=True)
        MAP_FILE.write_text(json.dumps(data, indent=2), encoding="utf-8")
        print(f"[map maker] Saved map -> {MAP_FILE}")
        self._respond(200, b'{"ok": true}', "application/json; charset=utf-8")

    def _serve_static(self) -> None:
        rel = self.path.lstrip("/") or "index.html"
        rel = rel.split("?", 1)[0]
        target = (WEB_DIR / rel).resolve()

        if WEB_DIR not in target.parents and target != WEB_DIR:
            self.send_error(403, "Forbidden")
            return
        if not target.exists() or not target.is_file():
            self.send_error(404, "Not found")
            return

        content_type = CONTENT_TYPES.get(target.suffix, "application/octet-stream")
        self._respond(200, target.read_bytes(), content_type)

    def _respond(self, status: int, body: bytes, content_type: str) -> None:
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


def main() -> None:
    port = int(sys.argv[1]) if len(sys.argv) > 1 else DEFAULT_PORT
    EXPORTS_DIR.mkdir(parents=True, exist_ok=True)
    server = ThreadingHTTPServer(("127.0.0.1", port), MapMakerHandler)
    print(f"[map maker] Serving {WEB_DIR} on http://127.0.0.1:{port}")
    print(f"[map maker] Saving to {MAP_FILE}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n[map maker] Shutting down.")


if __name__ == "__main__":
    main()
