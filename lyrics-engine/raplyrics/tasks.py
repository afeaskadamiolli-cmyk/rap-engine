import json
from dataclasses import dataclass, fields


TASKS = {
    "rhyme": "提供贴合当前创作语境的中文韵脚词组。每个候选是一组可一起用的词组，附短注说明口语用法。",
    "ideas": "提供可继续写的创意联想。使用具体动作、物件或场景建立意外联系，每个候选只展开一个点。",
    "fill": "为现有歌词的〔空〕补词，候选只给可填入的片段，尊重原段的口吻和句法。",
    "continue": "续写已有段落，保持叙述人和表演口吻，每个候选单独成段，并按要求换行。",
    "verse": "写多行的原创说唱实验片段，每个候选单独成段，并按指定句数换行。",
}

BASELINE_TASKS = {
    "rhyme": "生成中文韵脚词组。",
    "ideas": "生成创意联想。",
    "fill": "填写歌词中的〔空〕，只输出可填入的文字。",
    "continue": "续写现有歌词。",
    "verse": "写中文说唱歌词。",
}

RUBRIC = {
    "speech": {"label": "自然口语", "weight": 25},
    "attitude": {"label": "态度与表达张力", "weight": 25},
    "creativity": {"label": "创意", "weight": 20},
    "context": {"label": "上下文", "weight": 15},
    "rhyme": {"label": "押韵听感", "weight": 15},
}


@dataclass(frozen=True)
class Task:
    kind: str
    context: str
    theme: str = ""
    attitude: str = ""
    rhyme: str = ""
    syllables: int | None = None
    lines: int | None = None
    candidates: int = 5
    constraints: str = ""

    def __post_init__(self):
        if self.kind not in TASKS:
            raise ValueError("未知任务类型")
        for name in ("context", "theme", "attitude", "rhyme", "constraints"):
            if not isinstance(getattr(self, name), str):
                raise ValueError(f"{name} 必须是文本")
        if not self.context.strip():
            raise ValueError("请提供创作语境")
        if self.kind == "fill" and "〔空〕" not in self.context:
            raise ValueError("局部填词需要在现有歌词中标出〔空〕")
        if self.kind == "verse" and self.lines is None:
            object.__setattr__(self, "lines", 8)
        if self.lines is not None:
            if type(self.lines) is not int or not 1 <= self.lines <= 16:
                raise ValueError("句数必须是 1–16 的整数")
            if self.kind == "verse" and self.lines < 8:
                raise ValueError("歌词实验需要 8–16 行")
            if self.kind not in {"continue", "verse"}:
                raise ValueError("句数只用于续写和歌词实验")
        if self.syllables is not None and (type(self.syllables) is not int or not 1 <= self.syllables <= 80):
            raise ValueError("音节数必须是 1–80 的整数")
        if type(self.candidates) is not int or not 1 <= self.candidates <= 10:
            raise ValueError("候选数必须是 1–10 的整数")

    @classmethod
    def from_mapping(cls, data):
        return cls(**{field.name: data[field.name] for field in fields(cls) if field.name in data})

    def prompt(self, baseline=False):
        constraints = [
            f"创作语境：{self.context}",
            *[f"{label}：{value}" for label, value in (
                ("主题", self.theme),
                ("态度", self.attitude),
                ("目标韵脚", self.rhyme),
                ("每行目标音节数", self.syllables),
                ("每组句数", self.lines),
                ("其他要求", self.constraints),
            ) if value],
            f"JSON 的 candidates 数组必须恰好包含 {self.candidates} 个对象。每个对象是一组候选，组间互不重复。",
        ]
        instruction = BASELINE_TASKS[self.kind] if baseline else TASKS[self.kind]
        role = "请提供原创写作素材。" if baseline else "你是中文说唱的创作助手，提供原创写作素材。"
        return [
            {
                "role": "system",
                "content": role + '输出 JSON 对象 {"candidates":[{"text":"候选","note":"简短备注"}]}。'
                                  'text 和 note 都是字符串，多行用 JSON 换行表示。',
            },
            {"role": "user", "content": "\n".join([instruction, *constraints])},
        ]


def parse_candidates(text, task):
    try:
        payload = json.loads(text)
        candidates = payload["candidates"]
        if not isinstance(candidates, list):
            return [], ["candidates 必须是数组"]
    except (ValueError, TypeError, KeyError):
        return [], ["输出无法解析为候选 JSON"]

    errors = []
    if len(candidates) != task.candidates:
        errors.append(f"期望 {task.candidates} 组候选，实际 {len(candidates)} 组")
    seen = set()
    valid = []
    for index, candidate in enumerate(candidates, start=1):
        if (
            not isinstance(candidate, dict)
            or not isinstance(candidate.get("text"), str)
            or not candidate["text"].strip()
            or not isinstance(candidate.get("note"), str)
        ):
            errors.append(f"第 {index} 组应包含非空 text 和字符串 note")
            continue
        content = candidate["text"].strip()
        if content in seen:
            errors.append(f"第 {index} 组内容重复")
        seen.add(content)
        if task.lines is not None:
            count = sum(bool(line.strip()) for line in content.splitlines())
            if count != task.lines:
                errors.append(f"第 {index} 组期望 {task.lines} 行，实际 {count} 行")
        valid.append({"text": content, "note": candidate["note"]})
    return valid, errors
