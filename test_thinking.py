"""Streaming the model's thinking. Run: .venv/bin/python test_thinking.py

Real memory_db against a fake Ollama on a loopback port that speaks NDJSON over chunked HTTP.
No real Ollama, no outside network.
"""
import json
import sys
import threading
import time
import traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import memory_db as mdb

RESULTS = []


def check(name):
    def deco(fn):
        try:
            fn()
            RESULTS.append((name, True, ""))
            print(f"[PASS] {name}")
        except Exception as exc:  # noqa: BLE001
            RESULTS.append((name, False, repr(exc)))
            print(f"[FAIL] {name}: {exc!r}")
            traceback.print_exc(limit=3)
        return fn

    return deco


SCRIPT = {"lines": [], "gap": 0.0, "forever": False, "raw": None}
SEEN = []


def line(thinking="", content="", done=False, **extra):
    msg = {"role": "assistant", "content": content}
    if thinking:
        msg["thinking"] = thinking
    return {"model": "qwen3:8b", "message": msg, "done": done, **extra}


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *a):  # silence
        pass

    def _chunk(self, data: bytes):
        self.wfile.write(f"{len(data):x}\r\n".encode() + data + b"\r\n")
        self.wfile.flush()

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        SEEN.append(body)
        self.send_response(200)
        self.send_header("Content-Type", "application/x-ndjson")
        self.send_header("Transfer-Encoding", "chunked")
        self.end_headers()
        try:
            if SCRIPT["raw"] is not None:
                self._chunk(SCRIPT["raw"])
            for item in SCRIPT["lines"]:
                self._chunk((json.dumps(item) + "\n").encode())
                time.sleep(SCRIPT["gap"])
            while SCRIPT["forever"]:
                self._chunk((json.dumps(line(thinking="x")) + "\n").encode())
                time.sleep(0.2)
            self.wfile.write(b"0\r\n\r\n")
        except (BrokenPipeError, ConnectionResetError, OSError):
            pass


httpd = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
httpd.daemon_threads = True
httpd.handle_error = lambda *a: None  # a client that closes mid-stream is part of the tests
threading.Thread(target=httpd.serve_forever, daemon=True).start()
mdb.OLLAMA_URL = f"http://127.0.0.1:{httpd.server_port}/api/chat"


def script(*lines, gap=0.0, forever=False, raw=None):
    SCRIPT.update(lines=list(lines), gap=gap, forever=forever, raw=raw)
    SEEN.clear()


MSGS = [{"role": "user", "content": "q"}]
GOOD = (
    line(thinking="考え"),
    line(thinking="中"),
    line(content="回"),
    line(content="答", done=True, prompt_eval_count=11, eval_count=7),
)


@check("a. Deltas arrive in order, thinking and content apart; the return value is the content only")
def _():
    script(*GOOD)
    got = []
    out = mdb.call_ollama("qwen3:8b", MSGS, think=True, on_delta=lambda k, t: got.append((k, t)))
    assert got == [("thinking", "考え"), ("thinking", "中"), ("content", "回"), ("content", "答")], got
    assert out == "回答", out


@check("b. Streaming is asked for only when a callback is given; without one the call is the old single reply")
def _():
    script(*GOOD)
    mdb.call_ollama("qwen3:8b", MSGS, think=True, on_delta=lambda k, t: None)
    assert SEEN[-1]["stream"] is True and SEEN[-1]["think"] is True, SEEN[-1]
    payload = mdb.build_chat_payload("qwen3:8b", MSGS)
    assert payload["stream"] is False


@check("c. Token usage of the final chunk is recorded once")
def _():
    script(*GOOD)
    scope = mdb.begin_usage()
    mdb.call_ollama("qwen3:8b", MSGS, think=True, on_delta=lambda k, t: None)
    assert (scope["prompt"], scope["completion"], scope["calls"]) == (11, 7, 1), scope


@check("d. A think block inside the content is still stripped from the answer")
def _():
    script(line(content="<think>secret</think>"), line(content="答え", done=True))
    out = mdb.call_ollama("qwen3:8b", MSGS, think=True, on_delta=lambda k, t: None)
    assert out == "答え", out


@check("e. An error line, a bad JSON line, a stream cut before 'done', and an empty answer are OllamaError")
def _():
    for lines, raw in (
        ([{"error": "boom"}], None),
        ([], b"not json\n"),
        ([line(content="x")], None),  # ends without done
        ([line(thinking="t", done=True)], None),  # no content at all
    ):
        script(*lines, raw=raw)
        try:
            mdb.call_ollama("qwen3:8b", MSGS, think=True, on_delta=lambda k, t: None)
        except mdb.OllamaError:
            continue
        raise AssertionError(f"no OllamaError for {lines!r} {raw!r}")


@check("f. One huge line (no newline) cannot grow memory: OllamaError, not a hang")
def _():
    script(raw=b"{" + b"a" * 2_000_000)
    started = time.monotonic()
    try:
        mdb.call_ollama("qwen3:8b", MSGS, think=True, on_delta=lambda k, t: None)
    except mdb.OllamaError:
        pass
    else:
        raise AssertionError("accepted a 2 MB line")
    assert time.monotonic() - started < 10


@check("g. Stop mid-thinking: cancel() wakes the blocked read at once and raises RunCancelled")
def _():
    script(line(thinking="a"), forever=True)
    token = mdb.CancelToken()  # not begin_cancel(): that would stay set on this thread
    first = threading.Event()
    result = {}

    def work():
        try:
            mdb._CANCEL.set(token)
            mdb.call_ollama("qwen3:8b", MSGS, think=True, timeout=60, on_delta=lambda k, t: first.set())
            result["out"] = "returned"
        except BaseException as exc:  # noqa: BLE001
            result["out"] = type(exc).__name__

    th = threading.Thread(target=work)
    th.start()
    assert first.wait(5), "no delta before the stop"
    started = time.monotonic()
    token.cancel()
    th.join(5)
    assert not th.is_alive()
    assert result["out"] == "RunCancelled", result
    assert time.monotonic() - started < 3
    script()


@check("h. The timeout is a total deadline: a stream that never ends is cut, not waited on forever")
def _():
    script(forever=True)
    started = time.monotonic()
    try:
        mdb.call_ollama("qwen3:8b", MSGS, think=True, timeout=1, on_delta=lambda k, t: None)
    except mdb.OllamaError:
        pass
    else:
        raise AssertionError("an endless stream returned")
    assert time.monotonic() - started < 6
    script()


@check("i. A callback that raises does not break the answer")
def _():
    script(*GOOD)

    def bad(kind, text):
        raise RuntimeError("client gone")

    assert mdb.call_ollama("qwen3:8b", MSGS, think=True, on_delta=bad) == "回答"


failed = [r for r in RESULTS if not r[1]]
print(f"\n{len(RESULTS) - len(failed)}/{len(RESULTS)} passed")
httpd.shutdown()
sys.exit(1 if failed else 0)
