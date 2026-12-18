import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { ERROR_CODES, ALERTING_ERROR_CODES, isKnownErrorCode } from '@alarmtalk/shared';

const SRC = join(import.meta.dirname, '..', 'src');

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return walk(path);
    return path.endsWith('.ts') ? [path] : [];
  });
}

/** `error_code: 'X'` 로 적힌 리터럴을 전부 모은다(파일:줄 과 함께). */
function collectLiterals(): { file: string; line: number; code: string }[] {
  const out: { file: string; line: number; code: string }[] = [];
  for (const file of walk(SRC)) {
    // 목록 자체와 그것을 소비하는 헬퍼는 검사 대상이 아니다.
    if (file.endsWith(join('lib', 'api-error.ts'))) continue;
    if (file.endsWith(join('middleware', 'errorCode.ts'))) continue;
    readFileSync(file, 'utf8')
      .split('\n')
      .forEach((text, index) => {
        // `error_code: 'X'` 와 `errorBody('X', ...)` — 코드가 리터럴로 적히는 두 형태.
        for (const m of text.matchAll(/(?:error_code:\s*|errorBody\(\s*)'([^']+)'/g)) {
          out.push({ file: file.slice(SRC.length + 1), line: index + 1, code: m[1] });
        }
        // 코드를 담아 돌려주는 판정 헬퍼(`{ ok: false, code: 'X' }` / `{ errorCode: 'X' }`).
        // ⚠ **`errorCode:` 도 잡아야 한다**(2026-09-08 문서 감사). `\bcode:` 는 그걸 구조적으로
        //   못 잡는다 — `errorCode` 안의 `r`↔`C` 사이에는 단어 경계가 없고 대소문자도 다르다.
        //   그 사각지대로 `TRANSACTION_OWNED_BY_OTHER_USER` 가 목록에 없는 채 응답에 실려 나갔다.
        for (const m of text.matchAll(/\b(?:error)?[Cc]ode:\s*'([A-Z][A-Z0-9_]+)'/g)) {
          out.push({ file: file.slice(SRC.length + 1), line: index + 1, code: m[1] });
        }
      });
  }
  return out;
}

describe('에러 코드 목록', () => {
  it('코드가 겹치지 않는다', () => {
    expect(new Set(ERROR_CODES).size).toBe(ERROR_CODES.length);
  });

  it('경보 목록은 전부 실재하는 코드다', () => {
    // ⚠ 여기가 어긋나면 **아무 경보도 오지 않는다** — 오탈자는 조용히 매칭에 실패할 뿐이다.
    for (const code of ALERTING_ERROR_CODES) {
      expect(isKnownErrorCode(code), `${code} 가 ERROR_CODES 에 없다`).toBe(true);
    }
  });

  it('결제 확정이 거절된 갈래는 경보로 올린다', () => {
    // ⚠ 2026-09-19 사고에서 우리는 **증상만** 봤다(`VOICE_FEATURE_REQUIRES_PAID_PLAN` —
    //   유료 사용자가 기능을 못 쓴다). 정작 원인인 확정 거절은 구조화 로그에만 남아 있어
    //   Sentry 에는 한 줄도 없었고, 무엇 때문에 무료로 보이는지 끝내 못 짚었다.
    //   사용자는 이미 돈을 냈고 고칠 수 있는 것은 우리뿐이라, 이 넷은 로그가 아니라 경보다.
    //   (`SUBSCRIPTION_EXPIRED` 는 정상 만료에서도 흔해 **일부러 뺀다** — 넣으면 진짜
    //   사고가 그 사이에 묻힌다.)
    for (const code of [
      'TRANSACTION_OWNED_BY_OTHER_USER',
      'TRANSACTION_ACCOUNT_MISMATCH',
      'CROSS_STORE_RENEWAL_ACTIVE',
      'APPLE_VERIFICATION_FAILED',
    ] as const) {
      expect(ALERTING_ERROR_CODES, `${code} 가 목록에서 빠지면 다음 사고에서도 원인이 안 보인다`).toContain(code);
    }
    expect(
      ALERTING_ERROR_CODES,
      '정상 만료까지 경보로 올리면 진짜 사고가 묻힌다',
    ).not.toContain('SUBSCRIPTION_EXPIRED');
  });

  it('기기 큐를 영구히 막는 400 은 경보로 올린다', () => {
    // 두 앱 모두 2xx 가 아닌 배치를 큐에서 지우지 않는다 — 이 400 이 한 번 나면 그 기기는
    // 그 뒤로 사용 기록을 하나도 못 올린다. 구조화 로그에만 남기면 아무도 보지 못한다.
    expect(ALERTING_ERROR_CODES).toContain('INVALID_USAGE_EVENTS');
  });

  it('목소리 등록의 말소리 없음 400 은 경보로 올린다 — 갑자기 늘면 전사가 고장 나 모든 등록이 막힌 것이다', () => {
    // 보통은 그 사람의 녹음이다(다시 녹음하면 풀린다). 그런데 판정이 전사의 글자 수라, 전사가 빈 글을 돌려주는
    // 고장은 '말소리 없음' 과 구별되지 않는다 — 그동안 모든 등록이 이 400 으로 막히고, 고칠 수 있는 것은 우리뿐이다
    // (`docs/spec/error-codes.md` §3).
    expect(ALERTING_ERROR_CODES).toContain('VOICE_CLONE_NO_SPEECH');
  });

  it('라우트가 내보내는 코드는 전부 목록에 있다', () => {
    // ⚠ 이 검사가 이 규약의 **유일한 강제 수단**이다. `error_code: 'FOO'` 는 그냥 문자열이라
    //   오타를 내도 컴파일이 통과하고, 그 코드로 분기하던 앱만 조용히 폴백으로 떨어진다.
    const unknown = collectLiterals().filter((x) => !isKnownErrorCode(x.code));
    expect(
      unknown.map((x) => `${x.file}:${x.line} ${x.code}`),
      '새 코드는 packages/shared/src/schemas/error-codes.ts 에 먼저 추가한다',
    ).toEqual([]);
  });

  it('목록에 있지만 아무 데서도 안 쓰는 코드는 없다', () => {
    // 사장된 코드는 앱의 문구 표만 부풀린다. 라우트에서 지웠으면 목록에서도 지운다.
    //
    // ⚠ 여기서는 **넓게** 훑는다 — `new RedemptionError('CODE_EXPIRED', …)` 나 삼항으로
    //   고르는 자리처럼 `error_code:` 라고 적히지 않는 형태가 많다. 위의 '모르는 코드'
    //   검사는 좁게 봐야 하지만(관계없는 대문자 상수까지 걸린다), 사용 여부는 넓게 본다.
    const used = new Set<string>();
    for (const file of walk(SRC)) {
      for (const m of readFileSync(file, 'utf8').matchAll(/'([A-Z][A-Z0-9_]{2,})'/g)) {
        if (isKnownErrorCode(m[1])) used.add(m[1]);
      }
    }
    // 미들웨어·전역 핸들러가 내는 코드는 리터럴이 아닌 자리에도 있어 예외로 둔다.
    const emittedElsewhere = new Set(['INTERNAL_ERROR']);
    // 지운 라우트만 내던 코드 — 옛 앱(1.2.x)의 알람 올리기(`POST/PATCH/DELETE /alarm`, 1.3 강제 업데이트 뒤)와 dev 스텁
    // 결제(`POST /billing/checkout`). 라우트는 지웠지만 목록에서는 일부러 지우지 않았다(코드는 계약이다).
    // 다른 라우트가 다시 쓰면 여기서 뺀다.
    const retiredWithRemovedRoutes = new Set([
      'CHECKOUT_DISABLED',
      'FREE_NOT_BILLABLE',
      'PLAN_INACTIVE',
      'PLAN_KEY_REQUIRED',
      'INVALID_ALARM_ID',
      'INVALID_ALARM_MODE',
      'INVALID_CHEER_SETTING',
      'INVALID_IS_ACTIVE',
      'INVALID_REPEAT_DAYS',
      'INVALID_SNOOZE_MINUTES',
      'INVALID_TIME_FORMAT',
      'INVALID_TIME_VALUE',
      'INVALID_VIBRATION_PATTERN',
      'INVALID_WAKE_MODE',
      'NOT_CONNECTED',
      'REQUIRED_FIELDS_MISSING',
    ]);
    for (const code of retiredWithRemovedRoutes) {
      expect(used.has(code), `${code} 를 다시 내보내면 retiredWithRemovedRoutes 에서 뺀다`).toBe(false);
    }
    const unused = ERROR_CODES.filter((c) => !used.has(c) && !emittedElsewhere.has(c) && !retiredWithRemovedRoutes.has(c));
    expect(unused).toEqual([]);
  });
});

/**
 * 본문을 리터럴이 아닌 방식으로 넘기는 자리들. 전부 자기 안에 `error_code` 를 담는다.
 * 새 헬퍼를 만들면 여기에 적어야 검사를 통과한다 — 그때 "이 헬퍼가 코드를 담는가" 를 본다.
 */
const KNOWN_INDIRECTIONS = [
  /^errorBody\(/, //                        auth.ts — 상태만 갈래별로 다른 자리
  /^\{\s*\.\.\./, //                       voice-profile.ts — 공용 거절 상수를 편 것
];

describe('에러 응답', () => {
  it('4xx/5xx 응답에는 반드시 error_code 가 있다', () => {
    // 코드 없는 에러는 앱이 문구를 고를 수 없고, 우리도 무엇이 얼마나 나갔는지 셀 수 없다.
    const offenders: string[] = [];
    for (const file of walk(SRC)) {
      const source = readFileSync(file, 'utf8');
      for (const m of source.matchAll(/c\.json\(/g)) {
        let i = m.index + m[0].length;
        let depth = 1;
        while (i < source.length && depth > 0) {
          if (source[i] === '(') depth++;
          else if (source[i] === ')') depth--;
          i++;
        }
        const body = source.slice(m.index + m[0].length, i - 1).trim();
        const status = /,\s*(\d{3})\s*(?:as\s+[A-Za-z]+)?\s*,?\s*$/.exec(body);
        if (!status || Number(status[1]) < 400) continue;
        if (body.includes('error_code')) continue;
        // 본문을 **헬퍼·상수로 만들어** 넘기는 자리. 그 헬퍼가 코드를 담고 있고, 위의
        // '리터럴은 전부 목록에 있다' 검사가 그 안쪽을 이미 본다.
        // ⚠ 목록으로 둔 이유: 새 우회 헬퍼가 생기면 여기서 걸려 **한 번 더 생각하게** 한다.
        if (KNOWN_INDIRECTIONS.some((re) => re.test(body))) continue;
        const line = source.slice(0, m.index).split('\n').length;
        offenders.push(`${file.slice(SRC.length + 1)}:${line}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
