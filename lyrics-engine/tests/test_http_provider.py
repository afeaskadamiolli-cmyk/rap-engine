import json
import os
import unittest
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
from unittest.mock import patch

from lyrics import build_parser
from raplyrics.evaluation import run_task
from raplyrics.providers import provider_from_args
from raplyrics.tasks import Task


TEST_ENV = "RAPLYRICS_HTTP_FIXTURE_KEY"
TEST_KEY = "diagnostic-key-for-local-http-fixture"
OUTPUT = json.dumps({"candidates": [{"text": "开关摁下去，凉气才开口", "note": ""}]}, ensure_ascii=False)


@contextmanager
def serve(body, media="application/json", status=200):
    captured = {}

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            size = int(self.headers["Content-Length"])
            captured.update(path=self.path, headers=self.headers, body=json.loads(self.rfile.read(size)))
            data = body.encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", media)
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def log_message(self, format, *args):
            pass

    with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
        thread = Thread(target=server.serve_forever, kwargs={"poll_interval": 0.01}, daemon=True)
        thread.start()
        try:
            yield f"http://127.0.0.1:{server.server_port}/v1", captured
        finally:
            server.shutdown()
            thread.join(timeout=1)


def provider(address, kind="responses", extras=()):
    args = build_parser().parse_args([
        "generate", "ideas", "--context", "演练", "--provider", kind,
        "--model", "gpt-6.2-sol", "--base-url", address, "--key-env", TEST_ENV, *extras,
    ])
    with patch.dict(os.environ, {TEST_ENV: TEST_KEY}):
        return provider_from_args(args)


class HttpProviderTests(unittest.TestCase):
    task = Task("ideas", "旧地铁的通风口", candidates=1)

    def test_chat_completions_passes_explicit_reasoning_and_json_options(self):
        reply = json.dumps({"choices": [{"message": {"content": OUTPUT}, "finish_reason": "stop"}]})
        with serve(reply) as (address, captured):
            result = run_task(self.task, provider(address, "chat-completions", [
                "--reasoning-effort", "none", "--json-output",
            ]))
        self.assertEqual(captured["path"], "/v1/chat/completions")
        self.assertEqual(captured["body"]["reasoning_effort"], "none")
        self.assertEqual(captured["body"]["response_format"], {"type": "json_object"})
        self.assertEqual(result["status"], "ok")

    def test_responses_json_sends_expected_fields_and_keeps_usage(self):
        payload = {
            "status": "completed", "model": "gpt-6.2-sol-fixture", "usage": {"input_tokens": 51, "output_tokens": 21},
            "output": [
                {"type": "reasoning", "summary": []},
                {"type": "message", "content": [{"type": "output_text", "text": OUTPUT}]},
            ],
        }
        raw = json.dumps(payload)
        with serve(raw) as (address, captured):
            result = run_task(self.task, provider(address, extras=["--reasoning-effort", "high"]))
        self.assertEqual(captured["path"], "/v1/responses")
        self.assertEqual(captured["headers"]["Authorization"], f"Bearer {TEST_KEY}")
        body = captured["body"]
        self.assertEqual(body["reasoning"], {"effort": "high"})
        self.assertEqual(body["instructions"], self.task.prompt()[0]["content"])
        self.assertEqual(body["input"], [
            {"role": "user", "content": [{"type": "input_text", "text": self.task.prompt()[1]["content"]}]},
        ])
        self.assertFalse(body["store"])
        self.assertNotIn("temperature", body)
        self.assertNotIn("max_output_tokens", body)
        self.assertEqual(result["status"], "ok")
        self.assertEqual(result["served_model"], "gpt-6.2-sol-fixture")
        self.assertEqual(result["usage"], payload["usage"])
        self.assertEqual(result["raw_response"], raw)

    def test_responses_stream_reads_final_status_usage_and_delta_fallback(self):
        events = [
            {"type": "response.output_text.delta", "delta": OUTPUT[:len(OUTPUT) // 2]},
            {"type": "response.output_text.delta", "delta": OUTPUT[len(OUTPUT) // 2:]},
            {"type": "response.completed", "response": {
                "status": "completed", "model": "fixture", "output": [],
                "usage": {"input_tokens": 43, "output_tokens": 31},
            }},
        ]
        raw = "".join(f"event: {event['type']}\ndata: {json.dumps(event)}\n\n" for event in events)
        with serve(raw, media="text/event-stream") as (address, captured):
            result = run_task(self.task, provider(address, extras=[
                "--responses-stream", "--max-tokens", "300", "--reasoning-effort", "high",
            ]))
        self.assertTrue(captured["body"]["stream"])
        self.assertEqual(captured["body"]["max_output_tokens"], 300)
        self.assertEqual(captured["headers"]["Accept"], "text/event-stream")
        self.assertEqual(result["raw_response"], raw)
        self.assertEqual(result["status"], "ok")
        self.assertEqual(result["usage"]["input_tokens"], 43)

    def test_error_envelope_redacts_test_key_and_preserves_diagnostic_body(self):
        with serve(json.dumps({"error": f"rate limit {TEST_KEY}"}), status=429) as (address, _):
            result = run_task(self.task, provider(address))
        self.assertEqual(result["status"], "provider_error")
        self.assertIn("429", result["error"])
        self.assertIn("rate limit [REDACTED]", result["raw_response"])
        self.assertNotIn(TEST_KEY, json.dumps(result))

    def test_missing_stream_end_does_not_return_partial_candidates(self):
        raw = f"data: {json.dumps({'type': 'response.output_text.delta', 'delta': OUTPUT})}\n\n"
        with serve(raw, "text/event-stream") as (address, _):
            result = run_task(self.task, provider(address, extras=["--responses-stream"]))
        self.assertEqual(result["status"], "provider_error")
        self.assertEqual(result["raw_response"], raw)

    def test_chat_completions_still_sends_compatible_defaults(self):
        raw = json.dumps({"choices": [{"message": {"content": OUTPUT}, "finish_reason": "stop"}]})
        with serve(raw) as (address, captured):
            result = run_task(self.task, provider(address, kind="chat-completions"))
        self.assertEqual(result["status"], "ok")
        self.assertEqual(captured["path"], "/v1/chat/completions")
        self.assertEqual(captured["body"]["messages"], self.task.prompt())
        self.assertEqual(captured["body"]["temperature"], 0.7)
        self.assertEqual(captured["body"]["max_tokens"], 2400)


if __name__ == "__main__":
    unittest.main()
