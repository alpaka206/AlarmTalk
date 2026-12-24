#!/usr/bin/env python3
"""CI 의 `lint` 잡을 이 맥에서 그대로 돌린다 — PR 을 올리기 전에 빨간불을 먼저 본다.

2026-11-01~12-24 의 실패 실행 11건 중 5건이 코드가 원인이었는데(한글 문구 검사·주석 근거·npm audit·안드로이드
lint), 다섯 다 PR 을 올린 뒤에야 CI 에서 알았다. 목록을 손으로 베끼면 CI 에 검사가 늘 때 여기만 낡으니
`.github/workflows/ci.yml` 의 `lint` 잡 스텝을 **그 자리에서 읽어** 돌린다.

    python3 scripts/ci-local.py            # lint 잡 전체(npm ci 는 건너뛴다 — 의존성은 이미 깔려 있다고 본다)
    python3 scripts/ci-local.py --android  # + 안드로이드 빌드 워크플로의 gradle 명령(유닛 테스트·release lint)

YAML 은 macOS 기본 ruby 로 읽는다(파이썬 기본 설치에는 YAML 파서가 없다).
"""
from __future__ import annotations

import json
import os
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SKIP = {"Require the `ci` label", "Install dependencies"}


def load(path: str) -> dict:
    out = subprocess.run(
        ["ruby", "-ryaml", "-rjson", "-e", "puts JSON.dump(YAML.load_file(ARGV[0]))", path],
        check=True, capture_output=True, text=True,
    ).stdout
    return json.loads(out)


def steps(workflow: str, job: str) -> list[tuple[str, str, str]]:
    j = load(os.path.join(ROOT, ".github/workflows", workflow))["jobs"][job]
    workdir = j.get("defaults", {}).get("run", {}).get("working-directory", ".")
    return [(s.get("name", s["run"][:40]), s["run"], s.get("working-directory", workdir))
            for s in j["steps"] if "run" in s and s.get("name") not in SKIP]


def main() -> int:
    plan = steps("ci.yml", "lint")
    if "--android" in sys.argv:
        plan += steps("android-build.yml", "android-build")
    env = dict(os.environ)
    if os.path.isdir("/opt/homebrew/opt/openjdk@17"):
        env.setdefault("JAVA_HOME", "/opt/homebrew/opt/openjdk@17")
    failed = []
    for name, script, workdir in plan:
        r = subprocess.run(["bash", "-e", "-c", script], cwd=os.path.join(ROOT, workdir),
                           env=env, capture_output=True, text=True)
        print(("ok   " if r.returncode == 0 else "FAIL ") + name)
        if r.returncode != 0:
            failed.append(name)
            print((r.stdout + r.stderr).rstrip()[-3000:], "\n")
    print(f"\n{len(plan) - len(failed)}/{len(plan)} 통과" + (f" — 실패: {', '.join(failed)}" if failed else ""))
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
