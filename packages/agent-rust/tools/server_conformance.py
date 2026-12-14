#!/usr/bin/env python3
"""Runs agent-protocol's SERVER conformance against this crate's gateway.

Starts `target/debug/gateway` (built with the `gateway` feature) on a free loopback port with
the conformance profile's agent, pointed at the address the runner's scripted model will listen
on, runs `packages/agent-protocol/conformance/server-runner.ts` against it and stops the
gateway. Exit code: the runner's. Extra arguments go to the runner (`--only a,b`).
"""
import os
import socket
import subprocess
import sys
import time
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RUNNER = os.path.join(ROOT, "..", "agent-protocol", "conformance", "server-runner.ts")


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def main() -> int:
    gateway_port, model_port = free_port(), free_port()
    model = f"http://127.0.0.1:{model_port}/v1"
    gateway = f"http://127.0.0.1:{gateway_port}"
    env = {k: v for k, v in os.environ.items() if k != "GATEWAY_TOKEN"}
    server = subprocess.Popen(
        [os.path.join(ROOT, "target", "debug", "gateway"), "--model", model, "--port", str(gateway_port)],
        env=env,
    )
    try:
        deadline = time.time() + 20
        while True:
            try:
                with urllib.request.urlopen(gateway + "/healthz", timeout=1) as r:
                    if r.status == 200:
                        break
            except OSError:
                pass
            if server.poll() is not None or time.time() > deadline:
                print("the gateway did not start", file=sys.stderr)
                return 1
            time.sleep(0.1)
        return subprocess.call(
            [
                "node",
                "--experimental-strip-types",
                "--disable-warning=ExperimentalWarning",
                RUNNER,
                "--gateway",
                gateway,
                "--model",
                model,
                *sys.argv[1:],
            ],
            cwd=ROOT,
        )
    finally:
        server.terminate()
        try:
            server.wait(timeout=5)
        except subprocess.TimeoutExpired:
            server.kill()


if __name__ == "__main__":
    sys.exit(main())
