"""Serves this folder: http://localhost:8766 for this computer, https://<its address>:8767 for a phone.

A browser gives the microphone to https and localhost only, so the phone gets https with a
certificate made here for this run; the phone warns about it once. Only static files are served, and
the key typed into the page never comes here.
"""

import functools
import http.server
import pathlib
import socket
import ssl
import subprocess
import tempfile
import threading


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, ".js": "text/javascript"}

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, *args):
        pass


def my_address():
    """The address other devices reach this computer at. Nothing is sent."""
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as probe:
        try:
            probe.connect(("192.0.2.1", 9))
            return probe.getsockname()[0]
        except OSError:
            return "127.0.0.1"


def certificate(folder, address):
    pem = pathlib.Path(folder) / "both.pem"
    config = pathlib.Path(folder) / "openssl.cnf"
    config.write_text(
        "[req]\ndistinguished_name=dn\nx509_extensions=ext\nprompt=no\n[dn]\nCN=voice-mic-check\n"
        f"[ext]\nsubjectAltName=IP:{address},DNS:localhost\nextendedKeyUsage=serverAuth\n"
    )
    subprocess.run(
        ["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "30", "-sha256"]
        + ["-config", str(config), "-keyout", str(pem), "-out", str(pem) + ".crt"],
        check=True,
        capture_output=True,
    )
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain(str(pem) + ".crt", str(pem))
    return context


def main():
    handler = functools.partial(Handler, directory=str(pathlib.Path(__file__).resolve().parent))
    local = http.server.ThreadingHTTPServer(("127.0.0.1", 8766), handler)
    print("On this computer:  http://localhost:8766", flush=True)
    address = my_address()
    try:
        with tempfile.TemporaryDirectory() as folder:
            context = certificate(folder, address)
        phone = http.server.ThreadingHTTPServer(("0.0.0.0", 8767), handler)
        # The handshake in the connection's own thread: a phone that hesitates blocks nobody.
        phone.socket = context.wrap_socket(phone.socket, server_side=True, do_handshake_on_connect=False)
        threading.Thread(target=phone.serve_forever, daemon=True).start()
        print(f"On a phone, same Wi-Fi:  https://{address}:8767  (accept the warning)", flush=True)
    except (OSError, subprocess.CalledProcessError, ssl.SSLError) as error:
        print(f"No address for a phone: {error}", flush=True)
    print("Ctrl+C stops it.", flush=True)
    try:
        local.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
