#!/usr/bin/env python3
"""안드로이드·iOS 진동 패턴 목록이 같은지 본다.

## 왜 있는가

iOS 는 진동 화면이 없지만 같은 값을 enum 으로 읽고 편집기 저장 때 그 enum 의 값으로 다시 적는다 — 목록에 없는
값은 `.default` 로 읽혀(`LocalAlarmRecord.vibrationPatternEnum`) 안드로이드에서 고른 패턴이 iOS 에서 열고 저장하는
순간 '기본' 으로 덮인다(Codex #887). 두 목록은 언어가 달라 **같은 값을 손으로** 둔다.
(예전에는 서버 목록도 비교했다 — 옛 앱의 알람 올리기 `POST·PATCH /alarm` 이 값을 검사했다. 1.3 강제 업데이트 뒤
그 라우트를 지워 서버에는 목록이 없다.)

## 무엇을 비교하는가

| 안드로이드(기준) | iOS |
| --- | --- |
| `data/AlarmConstants.kt` 의 `object VibrationPatterns` 안 `val all = listOf(...)` (상수 이름 → `const val` 값) | `AlarmEnums.swift` 의 `enum VibrationPattern: String` 의 `case`(원시값이 없으면 이름) |

걸리는 것: 선언을 못 찾는다 / 문자열·상수가 아닌 항목이 섞였다 / 같은 값이 두 번 있다 / 두 집합이 다르다
(순서는 보지 않는다).
이 맥의 시스템 python3(3.9)로 돈다.

    python3 scripts/check-vibration-patterns.py --self-test   # 검사기 자체만
    python3 scripts/check-vibration-patterns.py               # 저장소 검사
"""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ANDROID = ROOT / "apps/android-native/app/src/main/java/com/alarmtalk/app/data/AlarmConstants.kt"
IOS = ROOT / "apps/ios-native/AlarmTalk/AlarmEnums.swift"


class CheckError(Exception):
    pass


def _strip_line_comments(text):
    return re.sub(r"//[^\n]*", "", text)


def _block_after(text, header):
    """`header` 뒤의 첫 `{` 부터 짝이 맞는 `}` 까지를 돌려준다."""
    start = text.find(header)
    if start < 0:
        raise CheckError("선언을 찾지 못했다: " + header)
    open_at = text.find("{", start)
    if open_at < 0:
        raise CheckError("여는 중괄호가 없다: " + header)
    depth = 0
    for i in range(open_at, len(text)):
        if text[i] == "{":
            depth += 1
        elif text[i] == "}":
            depth -= 1
            if depth == 0:
                return text[open_at + 1:i]
    raise CheckError("닫는 중괄호가 없다: " + header)


def android_patterns(source):
    body = _strip_line_comments(_block_after(source, "object VibrationPatterns"))
    consts = dict(re.findall(r'const\s+val\s+(\w+)\s*=\s*"([^"]*)"', body))
    m = re.search(r"val\s+all\s*=\s*listOf\((.*?)\)", body, re.S)
    if not m:
        raise CheckError("VibrationPatterns.all = listOf(...) 를 찾지 못했다")
    values = []
    for item in [x.strip() for x in m.group(1).split(",") if x.strip()]:
        if item in consts:
            values.append(consts[item])
        elif re.fullmatch(r'"[^"]*"', item):
            values.append(item[1:-1])
        else:
            raise CheckError("안드로이드 목록에 읽을 수 없는 항목이 있다: " + item)
    return values


def ios_patterns(source):
    body = _strip_line_comments(_block_after(source, "enum VibrationPattern"))
    values = []
    for m in re.finditer(r"\bcase\s+([^\n]+)", body):
        for part in [p.strip() for p in m.group(1).split(",") if p.strip()]:
            raw = re.fullmatch(r'`?(\w+)`?\s*=\s*"([^"]*)"', part)
            bare = re.fullmatch(r"`?(\w+)`?", part)
            if raw:
                values.append(raw.group(2))
            elif bare:
                values.append(bare.group(1))
            else:
                raise CheckError("iOS enum 에 읽을 수 없는 case 가 있다: " + part)
    if not values:
        raise CheckError("iOS enum VibrationPattern 에 case 가 없다")
    return values


def compare(android, ios):
    problems = []
    for name, values in [("안드로이드", android), ("iOS", ios)]:
        dupes = sorted({v for v in values if values.count(v) > 1})
        if dupes:
            problems.append(name + " 목록에 같은 값이 두 번 있다: " + ", ".join(dupes))
    ios_missing = sorted(set(android) - set(ios))
    ios_extra = sorted(set(ios) - set(android))
    if ios_missing:
        problems.append("iOS enum 에 없는 안드로이드 패턴(iOS 에서 열고 저장하면 '기본' 으로 덮인다): " + ", ".join(ios_missing))
    if ios_extra:
        problems.append("안드로이드에 없는 iOS 패턴: " + ", ".join(ios_extra))
    return problems


def self_test():
    kt = '''
object VibrationPatterns {
    const val DEFAULT = "default"
    const val SOS = "sos" // 주석
    const val NONE = "none"

    val all = listOf(
        DEFAULT,
        SOS,
        NONE,
    )
}
'''
    assert android_patterns(kt) == ["default", "sos", "none"], android_patterns(kt)
    assert compare(["a", "a"], ["a"])[0].startswith("안드로이드 목록에 같은 값")
    swift = '''enum VibrationPattern: String, Codable, CaseIterable {
    case `default`
    case sos
    case offBeat = "off_beat" // 주석
}
'''
    assert ios_patterns(swift) == ["default", "sos", "off_beat"], ios_patterns(swift)
    assert compare(["default", "sos", "off_beat"], ios_patterns(swift)) == []
    behind = compare(["default", "sos", "off_beat", "new_one"], ios_patterns(swift))
    assert len(behind) == 1 and "new_one" in behind[0] and "iOS" in behind[0], behind
    try:
        android_patterns("object Other { }")
        raise AssertionError("선언 없음을 놓쳤다")
    except CheckError:
        pass
    print("self-test ok")


def main():
    if "--self-test" in sys.argv[1:]:
        self_test()
        return 0
    try:
        android = android_patterns(ANDROID.read_text(encoding="utf-8"))
        ios = ios_patterns(IOS.read_text(encoding="utf-8"))
    except CheckError as e:
        print("check-vibration-patterns: " + str(e))
        return 1
    problems = compare(android, ios)
    if problems:
        for p in problems:
            print("check-vibration-patterns: " + p)
        return 1
    print("check-vibration-patterns: ok (%d종)" % len(android))
    return 0


if __name__ == "__main__":
    sys.exit(main())
