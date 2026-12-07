import json
import math
import os
from dataclasses import dataclass
from http.client import IncompleteRead
from typing import Protocol
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from .tasks import Task


@dataclass(frozen=True)
class Completion:
    text: str
    raw: str
    model: str | None
    usage: dict | None = None
    finish_reason: str | None = None


class ProviderFailure(Exception):
    def __init__(self, message, raw=None):
        super().__init__(message)
        self.raw = raw


class Provider(Protocol):
    name: str
    model: str
    params: dict

    def complete(self, messages: list[dict], task: Task) -> Completion: ...


class MockProvider:
    name = "mock"
    model = "offline-fixture-v1"
    params = {}

    def complete(self, messages, task):
        candidates = []
        for index in range(1, task.candidates + 1):
            lines = [
                f"〔演练 {task.kind} {index}.{line}〕"
                for line in range(1, (task.lines or 1) + 1)
            ]
            candidates.append({"text": "\n".join(lines), "note": "接口演练"})
        raw = json.dumps({"candidates": candidates}, ensure_ascii=False)
        return Completion(raw, raw, self.model, finish_reason="fixture")


class RejectRedirects(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class HttpProvider:
    route: str

    def __init__(self, args):
        if not args.model or not args.model.strip():
            raise ValueError("真实 Provider 需要 --model")
        address = args.endpoint
        if not address and args.base_url:
            address = f"{args.base_url.rstrip('/')}/{self.route}"
        if not address:
            raise ValueError("真实 Provider 需要 --endpoint 或 --base-url")
        endpoint = urlsplit(address)
        local = endpoint.hostname in {"localhost", "127.0.0.1", "::1"}
        if (
            not endpoint.hostname
            or endpoint.username is not None
            or endpoint.password is not None
            or endpoint.query
            or endpoint.fragment
            or (endpoint.scheme != "https" and not (local and endpoint.scheme == "http"))
        ):
            raise ValueError("端点需要 HTTPS 或本地回环 HTTP，且 URL 不得包含凭据或查询参数")
        self.key = os.environ.get(args.key_env) if args.key_env else None
        if args.key_env and not self.key:
            raise ValueError(f"未找到凭据环境变量 {args.key_env}")
        if args.temperature is not None and (not math.isfinite(args.temperature) or not 0 <= args.temperature <= 2):
            raise ValueError("temperature 必须在 0–2 之间")
        if args.max_tokens is not None and not 1 <= args.max_tokens <= 100_000:
            raise ValueError("max-tokens 必须在 1–100000 之间")
        if not math.isfinite(args.timeout) or not 0 < args.timeout <= 300:
            raise ValueError("timeout 必须在 0–300 秒之间，且大于 0")
        self.endpoint = address
        self.model = args.model
        self.timeout = args.timeout
        self.opener = build_opener(RejectRedirects())

    def post(self, payload, accept="application/json"):
        data = json.dumps(payload).encode("utf-8")
        headers = {"Content-Type": "application/json", "Accept": accept}
        if self.key:
            headers["Authorization"] = f"Bearer {self.key}"
        request = Request(self.endpoint, data, headers, method="POST")
        try:
            with self.opener.open(request, timeout=self.timeout) as response:
                media_type = response.headers.get_content_type()
                raw = response.read().decode("utf-8", errors="replace")
        except HTTPError as exc:
            with exc:
                raw = exc.read().decode("utf-8", errors="replace")
            raise ProviderFailure(f"模型端点返回 HTTP {exc.code}", self.redact(raw)) from exc
        except IncompleteRead as exc:
            raw = exc.partial.decode("utf-8", errors="replace")
            raise ProviderFailure("模型连接在响应结束前关闭", self.redact(raw)) from exc
        except (URLError, OSError) as exc:
            raise ProviderFailure(f"模型连接失败（{type(exc).__name__}）") from exc
        return self.redact(raw), media_type

    def redact(self, raw):
        return raw.replace(self.key, "[REDACTED]") if self.key else raw


class ChatCompletionsProvider(HttpProvider):
    name = "chat-completions"
    route = "chat/completions"

    def __init__(self, args):
        super().__init__(args)
        self.params = {
            "temperature": 0.7 if args.temperature is None else args.temperature,
            "max_tokens": 2400 if args.max_tokens is None else args.max_tokens,
        }
        if args.reasoning_effort is not None:
            self.params["reasoning_effort"] = args.reasoning_effort
        if args.json_output:
            self.params["response_format"] = {"type": "json_object"}

    def complete(self, messages, task):
        raw, _ = self.post({"model": self.model, "messages": messages, **self.params})
        try:
            payload = json.loads(raw)
            option = payload["choices"][0]
            text = option["message"]["content"]
            if text is None and option.get("finish_reason") in {"content_filter", "tool_calls"}:
                text = ""
            if not isinstance(text, str):
                raise TypeError("content")
            return Completion(text, raw, payload.get("model"), payload.get("usage"), option.get("finish_reason"))
        except (TypeError, ValueError, KeyError, IndexError, AttributeError) as exc:
            raise ProviderFailure("模型响应不符合 Chat Completions 格式", raw) from exc

def response_events(raw):
    event_type = None
    fields = []
    # An SSE server can split data into multiple lines within one event.
    for line in [*raw.splitlines(), ""]:
        if line.startswith("event:"):
            event_type = line[6:].strip()
        elif line.startswith("data:"):
            fields.append(line[5:].removeprefix(" "))
        elif not line:
            if fields and fields != ["[DONE]"]:
                payload = json.loads("\n".join(fields))
                yield payload.get("type") or event_type, payload
            event_type = None
            fields.clear()


def stream_response(raw):
    deltas = {}
    for event, payload in response_events(raw):
        if event == "response.output_text.delta":
            key = (payload.get("output_index", 0), payload.get("content_index", 0))
            deltas.setdefault(key, []).append(payload["delta"])
        if event in {"response.completed", "response.incomplete", "response.failed"}:
            response = payload["response"]
            text = "\n".join("".join(deltas[key]) for key in sorted(deltas))
            return response, text
        if event == "error":
            raise ProviderFailure("Responses 流返回错误", raw)
    raise ProviderFailure("Responses 流缺少终止事件", raw)


class ResponsesProvider(HttpProvider):
    name = "responses"
    route = "responses"

    def __init__(self, args):
        super().__init__(args)
        self.params = {"store": False, "stream": args.responses_stream}
        if args.reasoning_effort:
            self.params["reasoning"] = {"effort": args.reasoning_effort}
        if args.temperature is not None:
            self.params["temperature"] = args.temperature
        if args.max_tokens is not None:
            self.params["max_output_tokens"] = args.max_tokens

    def complete(self, messages, task):
        instructions = "\n\n".join(item["content"] for item in messages if item["role"] == "system")
        inputs = [
            {"role": item["role"], "content": [{"type": "input_text", "text": item["content"]}]}
            for item in messages if item["role"] != "system"
        ]
        preferred_type = "text/event-stream" if self.params["stream"] else "application/json"
        raw, media_type = self.post(
            {"model": self.model, "instructions": instructions, "input": inputs, **self.params},
            preferred_type,
        )
        try:
            is_stream = media_type == "text/event-stream" or raw.startswith(("event:", "data:"))
            response, stream_text = stream_response(raw) if is_stream else (json.loads(raw), "")
            status = response.get("status", "completed")
            if status in {"incomplete", "failed", "cancelled"} or response.get("error"):
                raise ProviderFailure(f"Responses 返回 {status} 状态或错误", raw)
            blocks = [
                content for item in response.get("output", []) if item["type"] == "message"
                for content in item["content"]
            ]
            output_text = response.get("output_text") or "\n".join(
                item["text"] for item in blocks if item["type"] == "output_text"
            ) or stream_text
            if not isinstance(output_text, str):
                raise TypeError("output_text")
            if not output_text and not any(item["type"] == "refusal" for item in blocks):
                raise ProviderFailure("Responses 未返回候选正文", raw)
            finish_reason = status if output_text else "refusal"
            return Completion(output_text, raw, response.get("model"), response.get("usage"), finish_reason)
        except (TypeError, ValueError, KeyError, AttributeError) as exc:
            raise ProviderFailure("模型响应不符合 Responses 格式", raw) from exc


def provider_from_args(args):
    if args.json_output and args.provider != "chat-completions":
        raise ValueError("--json-output 仅用于 Chat Completions")
    if args.provider == "mock":
        return MockProvider()
    if args.provider == "responses":
        return ResponsesProvider(args)
    return ChatCompletionsProvider(args)
