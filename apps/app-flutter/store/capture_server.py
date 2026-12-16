#!/usr/bin/env python3
"""The capture server of the store screenshots (.github/workflows/store-screenshots.yml).

The integration test (integration_test/store_screenshots_test.dart) POSTs each scene's frame to
http://127.0.0.1:<port>/shot?name=<scene> as a PNG and waits for the answer. The server keeps
that frame under <out>/flutter/<scene>.png and, for a store scene (not an `x-` working frame),
runs --capture with {out} set to <out>/<scene>.png: the system's own screenshot (the simulator's,
status bar included, or the macOS window's). It answers 200 once the picture is on disk.

Loopback only; standard library only.
"""

import argparse
import http.server
import os
import re
import shlex
import subprocess
import sys
import time
import urllib.parse

parser = argparse.ArgumentParser()
parser.add_argument('--port', type=int, required=True)
parser.add_argument('--out', required=True)
parser.add_argument('--capture', default='', help='a command; {out} is the PNG to write')
args = parser.parse_args()
os.makedirs(os.path.join(args.out, 'flutter'), exist_ok=True)


class Handler(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        query = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
        name = (query.get('name') or [''])[0]
        if not re.fullmatch(r'[A-Za-z0-9._-]{1,80}', name):
            self.send_error(400, 'bad name')
            return
        length = int(self.headers.get('content-length') or '0')
        if length <= 0:
            self.send_error(411, 'a content-length is needed')
            return
        body = self.rfile.read(length)
        with open(os.path.join(args.out, 'flutter', name + '.png'), 'wb') as f:
            f.write(body)
        status = 200
        if args.capture and not name.startswith('x-'):
            target = os.path.join(args.out, name + '.png')
            command = args.capture.replace('{out}', shlex.quote(target))
            run = subprocess.run(command, shell=True, capture_output=True, text=True, timeout=60)
            ok = run.returncode == 0 and os.path.exists(target)
            print(f'capture {name}: {"ok" if ok else "FAILED"} {run.stdout} {run.stderr}', flush=True)
            if not ok:
                status = 500
        print(f'shot {name} ({len(body)} bytes)', flush=True)
        self.send_response(status)
        self.send_header('content-length', '0')
        self.send_header('connection', 'close')
        self.end_headers()

    def log_message(self, *a):
        pass


server = http.server.ThreadingHTTPServer(('127.0.0.1', args.port), Handler)
print(f'capture server on 127.0.0.1:{args.port} -> {args.out}', flush=True)
sys.stdout.flush()
server.serve_forever()
