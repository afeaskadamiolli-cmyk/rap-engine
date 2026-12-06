import json
import math
import os
from dataclasses import dataclass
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


class ChatCompletionsProvider:
    name = "chat-completions"

    def __init__(self, args):
        if not args.model or not args.model.strip():
            raise ValueError("真实 Provider 需要 --model")
        if not args.endpoint:
            raise ValueError("真实 Provider 需要 --endpoint")
        endpoint = urlsplit(args.endpoint)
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
        if not math.isfinite(args.temperature) or not 0 <= args.temperature <= 2:
            raise ValueError("temperature 必须在 0–2 之间")
        if not 1 <= args.max_tokens <= 100_000:
            raise ValueError("max-tokens 必须在 1–100000 之间")
        if not math.isfinite(args.timeout) or not 0 < args.timeout <= 300:
            raise ValueError("timeout 必须在 0–300 秒之间，且大于 0")
        self.endpoint = args.endpoint
        self.model = args.model
        self.timeout = args.timeout
        self.params = {"temperature": args.temperature, "max_tokens": args.max_tokens}
        self.opener = build_opener(RejectRedirects())

    def complete(self, messages, task):
        data = json.dumps({"model": self.model, "messages": messages, **self.params})
        headers = {"Content-Type": "application/json", "Accept": "application/json"}
        if self.key:
            headers["Authorization"] = f"Bearer {self.key}"
        request = Request(self.endpoint, data.encode("utf-8"), headers, method="POST")
        try:
            with self.opener.open(request, timeout=self.timeout) as response:
                raw = response.read().decode("utf-8", errors="replace")
        except HTTPError as exc:
            with exc:
                raw = exc.read().decode("utf-8", errors="replace")
            raise ProviderFailure(f"模型端点返回 HTTP {exc.code}", self.redact(raw)) from exc
        except (URLError, OSError) as exc:
            raise ProviderFailure(f"模型连接失败（{type(exc).__name__}）") from exc
        raw = self.redact(raw)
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

    def redact(self, raw):
        return raw.replace(self.key, "[REDACTED]") if self.key else raw


def provider_from_args(args):
    if args.provider == "mock":
        return MockProvider()
    return ChatCompletionsProvider(args)
