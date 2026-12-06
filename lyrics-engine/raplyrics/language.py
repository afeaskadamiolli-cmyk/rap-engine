import re
import unicodedata
from importlib.metadata import PackageNotFoundError, version


HAN = "\u3400-\u4dbf\u4e00-\u9fff"
HAN_CHAR = re.compile(f"[{HAN}]")
TOKENS = re.compile(f"[{HAN}]+|[a-z0-9]+")
LATIN_WORD = re.compile(r"[a-z][a-z0-9'-]+")
TOPICS = {
    "夜班": ("夜班", "晚班", "凌晨", "通宵", "下夜"),
    "通勤": ("地铁", "公交", "车站", "末班车", "堵车", "班车", "站台", "车头", "洗车"),
    "劳动": ("工位", "打卡", "工资", "老板", "扳手", "手套", "工牌", "接单", "干活"),
    "居住": ("租客", "房东", "楼上", "楼下", "窗", "楼道", "家门", "邻居"),
    "雨水": ("雨", "水滴", "天漏", "积水", "伞", "屋漏"),
    "听觉": ("响", "回声", "报站", "哨声", "车铃", "低音", "盖过"),
    "记忆": ("老地方", "以前", "想起", "旧", "小时候", "以前的", "怀念"),
    "离别": ("散场", "最后一班", "告别", "再见", "散伙", "不见", "远走"),
    "生计": ("缺钱", "余额", "账单", "房租", "公交费", "夜市", "赊账", "收摊"),
    "冲突": ("嘴硬", "顶嘴", "抬杠", "别闹", "冲突", "打断", "甩锅", "憋着"),
    "音乐": ("话筒", "押韵", "节拍", "拍子", "低音", "鼓点", "录音", "排练"),
    "照顾": ("垫一口", "给我留", "让着", "关心", "照看", "托付", "照顾"),
}
SLANG = ("嘴硬", "别闹", "甩锅", "摆烂", "破防", "翻篇", "接单", "顶嘴", "下夜", "打卡",
         "上头", "别急", "栽了", "真有你的", "绷不住", "整活", "拉垮")
IMAGES = ("扳手", "手套", "车头", "道闸", "站牌", "钥匙", "鞋带", "纸盒", "塑料袋", "耳机",
          "工牌", "楼道", "小票", "台灯", "旧窗", "公交", "墙", "铁门", "零钱", "水盆", "雨")
FINALS = set(("a o e ai ei ao ou an en ang eng ong er i ia ie iao iou ian in iang ing iong "
              "u ua uo uai uei uan uen uang ueng ü üe üan ün m n ng").split())
ONSETS = ("zh", "ch", "sh", "b", "p", "m", "f", "d", "t", "n", "l", "g", "k", "h", "j", "q", "x",
          "r", "z", "c", "s")
APPROXIMATE = (
    {"an", "ian", "uan", "üan"}, {"en", "in", "uen", "ün"},
    {"ang", "iang", "uang"}, {"eng", "ing", "ueng"}, {"ong", "iong"},
    {"ou", "iou"}, {"ei", "uei"}, {"ao", "iao"}, {"ai", "uai"}, {"a", "ia", "ua"},
)

# 常见字尾用于零依赖演练。完整中文查询可选 pypinyin。
FALLBACK_READINGS = {
    "头": "tou", "兜": "dou", "走": "zou", "后": "hou", "口": "kou", "手": "shou", "留": "liu",
    "秋": "qiu", "流": "liu", "就": "jiu", "酒": "jiu", "旧": "jiu", "有": "you", "右": "you",
    "拍": "pai", "白": "bai", "来": "lai", "开": "kai", "还": "hai", "在": "zai", "带": "dai",
    "班": "ban", "干": "gan", "晚": "wan", "安": "an", "山": "shan", "餐": "can", "站": "zhan",
    "间": "jian", "签": "qian", "见": "jian", "边": "bian", "线": "xian", "天": "tian",
    "响": "xiang", "墙": "qiang", "唱": "chang", "场": "chang", "上": "shang", "旁": "pang",
    "灯": "deng", "冷": "leng", "声": "sheng", "能": "neng", "行": "xing", "停": "ting",
    "清": "qing", "醒": "xing", "听": "ting", "风": "feng", "等": "deng", "门": "men",
    "肯": "ken", "真": "zhen", "人": "ren", "深": "shen", "根": "gen", "心": "xin",
    "雨": "yu", "鱼": "yu", "女": "nv", "去": "qu", "句": "ju", "词": "ci", "字": "zi",
    "车": "che", "河": "he", "多": "duo", "落": "luo", "火": "huo", "过": "guo",
    "结": "jie", "街": "jie", "节": "jie", "很": "hen", "对": "dui",
    "水": "shui", "退": "tui", "嘴": "zui", "回": "hui", "面": "mian", "早": "zao",
}


def normalized(text):
    return unicodedata.normalize("NFKC", text).casefold()


def terms(text):
    output = set()
    for token in TOKENS.findall(normalized(text)):
        if HAN_CHAR.match(token) and len(token) > 1:
            output.update(token[i:i + 2] for i in range(len(token) - 1))
        else:
            output.add(token)
    return output


def concepts(text):
    return {label for label, words in TOPICS.items() if any(word in text for word in words)}


def pinyin_final(syllable):
    # 保留 ü，折叠声调符号和以数字表示的声调。
    syllable = normalized(syllable).replace("u:", "ü").replace("v", "ü")
    letters = "".join(
        char for char in unicodedata.normalize("NFD", syllable)
        if not unicodedata.combining(char) or char == "\u0308"
    )
    letters = unicodedata.normalize("NFC", letters).rstrip("012345")
    if letters.startswith("y"):
        end = letters[1:]
        letters = f"ü{end[1:]}" if end.startswith("u") else end if end.startswith("i") else f"i{end}"
        if letters == "io":
            return None
    elif letters.startswith("w"):
        end = letters[1:]
        letters = end if end.startswith("u") else f"u{end}"
    else:
        for onset in ONSETS:
            if letters.startswith(onset) and letters not in FINALS:
                letters = letters[len(onset):]
                if onset in {"j", "q", "x"} and letters.startswith("u"):
                    letters = f"ü{letters[1:]}"
                if letters == "i" and onset in {"zh", "ch", "sh", "r", "z", "c", "s"}:
                    return "舌尖元音"
                break
    letters = {"iu": "iou", "ui": "uei", "un": "uen", "ue": "üe"}.get(letters, letters)
    if letters in FINALS:
        return letters
    return None


class Mandarin:
    def __init__(self):
        try:
            from pypinyin import Style, lazy_pinyin
            self.convert = lambda phrase: lazy_pinyin(phrase, style=Style.TONE3, errors=lambda chars: list(chars))
            self.backend = f"pypinyin-{version('pypinyin')}"
        except (ImportError, PackageNotFoundError):
            self.convert = lambda phrase: [FALLBACK_READINGS.get(char, "") for char in phrase]
            self.backend = "built-in-common-codas"

    def endings(self, text):
        text = normalized(text).strip()
        han_tail = re.search(f"([{HAN}]+)[^\\w]*$", text)
        if han_tail:
            readings = self.convert(han_tail[1][-32:])
        else:
            pinyin = text.strip(".,，。！？!?；;").split()
            readings = [part for item in pinyin for part in item.split("-") if part]
        # 未识别的末音保持断点，不能跨过它把前文当韵脚。
        result = []
        for syllable in reversed(readings):
            final = pinyin_final(syllable)
            if final is None:
                break
            result.append(final)
        return tuple(reversed(result))


def rhyme_match(target, found):
    if not target or not found:
        return None
    if len(target) > 1 and tuple(found[-len(target):]) == tuple(target):
        return "multi"
    if target[-1] == found[-1]:
        return "single"
    if any({target[-1], found[-1]} <= group for group in APPROXIMATE):
        return "near"
    return None


def features(lyrics, mandarin):
    lines = [line.strip() for line in lyrics.splitlines() if line.strip()]
    resolved = [mandarin.endings(line) for line in lines]
    suffixes = sorted({finals for finals in resolved if finals})
    tags = []
    for label in sorted(concepts(lyrics)):
        tags.append({"kind": "concept", "value": label, "confidence": 0.7})
    for phrase in sorted({word for words in TOPICS.values() for word in words if word in lyrics}):
        tags.append({"kind": "vocabulary", "value": phrase, "confidence": 0.9})
    for word in sorted(set(LATIN_WORD.findall(normalized(lyrics)))):
        tags.append({"kind": "vocabulary", "value": word, "confidence": 0.8})
    for phrase in SLANG:
        if phrase in lyrics:
            tags.append({"kind": "slang", "value": phrase, "confidence": 0.9})
    for image in IMAGES:
        if image in lyrics:
            tags.append({"kind": "image", "value": image, "confidence": 0.85})
    for marker, condition, confidence in (
        ("重复句", len(lines) > len(set(lines)), 1.0),
        ("问句", any(line.endswith(("?", "？")) for line in lines), 0.95),
        ("语码切换", bool(HAN_CHAR.search(lyrics) and LATIN_WORD.search(normalized(lyrics))), 0.9),
        ("首尾回环", len(lines) >= 3 and lines[0] == lines[-1], 0.95),
        ("物件铺陈", sum(1 for image in IMAGES if image in lyrics) >= 2, 0.6),
    ):
        if condition:
            tags.append({"kind": "technique", "value": marker, "confidence": confidence})
    return {
        "features": tags,
        "terms": sorted(terms(lyrics)),
        "rhyme_endings": suffixes,
        "rhyme_coverage": {"recognized": sum(bool(finals) for finals in resolved), "total": len(lines)},
    }
