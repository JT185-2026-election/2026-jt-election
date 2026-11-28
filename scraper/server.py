"""Tiny local helper server.

Serves the scraper/ folder (so enumerate.html can run CEC's own tree engine)
and accepts POST /save?name=<file>.json to write the enumerated link list
into ../data/.

    python3 scraper/server.py   # then open http://localhost:8765/enumerate.html
"""
import json
import os
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

ROOT = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(os.path.dirname(ROOT), "data")


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)

    def do_POST(self):
        u = urlparse(self.path)
        if u.path != "/save":
            self.send_error(404)
            return
        name = parse_qs(u.query).get("name", ["out.json"])[0]
        name = os.path.basename(name)  # no path traversal
        body = self.rfile.read(int(self.headers.get("Content-Length", 0)))
        json.loads(body)  # validate
        with open(os.path.join(DATA, name), "wb") as f:
            f.write(body)
        self.send_response(200)
        self.end_headers()
        self.wfile.write(b"ok")


if __name__ == "__main__":
    port = int(os.environ.get("PORT", 8765))
    print(f"serving {ROOT} on http://localhost:{port}")
    ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()
