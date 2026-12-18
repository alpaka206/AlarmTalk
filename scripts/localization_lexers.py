"""Localization audit lexers (standard library only).

Skip comments, preserve expression nesting and source offsets, and recurse into
interpolations. These lexers do not type-check Swift or Kotlin; callers must
validate the contexts they accept rather than assume every UI string is a key.
"""
import re, bisect

HANGUL = re.compile(r'[\u1100-\u11FF\u3130-\u318F\uAC00-\uD7A3]')

def build_cond(lines):
    stack = []
    cond_at_line = {}
    for idx, ln in enumerate(lines, 1):
        s = ln.strip()
        if s.startswith('#if ') or s.startswith('#if('):
            stack.append([s[3:].strip(), False])
        elif s.startswith('#elseif'):
            if stack: stack[-1] = [s[7:].strip(), False]
        elif s == '#else' or s.startswith('#else ') or s.startswith('#else/'):
            if stack: stack[-1][1] = True
        elif s.startswith('#endif'):
            if stack: stack.pop()
        cond_at_line[idx] = [tuple(x) for x in stack]
    return cond_at_line

def is_debug_only(cond):
    for text, in_else in cond:
        t = text.replace(' ', '')
        if t in ('DEBUG',) and not in_else:
            return True
        if t == '!DEBUG' and in_else:
            return True
    return False

class SwiftLexer:
    def __init__(self, src, fname=''):
        self.src = src; self.n = len(src); self.fname = fname
        self.line_starts = [0] + [m.end() for m in re.finditer('\n', src)]
        self.cond = build_cond(src.split('\n'))
        self.lits = []
    def lineno(self, pos):
        return bisect.bisect_right(self.line_starts, pos)
    def parse_string(self, pos, hashes, stack, parent=None):
        src = self.src; n = self.n
        multiline = src.startswith('"""', pos)
        q = '"""' if multiline else '"'
        j = pos + len(q)
        parts = []; buf = []
        close = q + '#'*hashes
        esc = '\\' + '#'*hashes
        interps = []
        while j < n:
            if src.startswith(close, j):
                if buf: parts.append(('lit', ''.join(buf)))
                return j + len(close), parts, multiline, interps
            if src.startswith(esc, j):
                k = j + len(esc)
                c = src[k] if k < n else ''
                if c == '(':
                    if buf: parts.append(('lit', ''.join(buf))); buf = []
                    k += 1
                    estart = k
                    k = self.scan_code(k, stack + [('interp', estart-1)], until_close=True)
                    parts.append(('interp', src[estart:k]))
                    interps.append((estart, k))
                    j = k + 1
                    continue
                mp = {'n':'\n','t':'\t','"':'"','\\':'\\',"'":"'",'0':'\0','r':'\r'}
                if c in mp: buf.append(mp[c]); j = k+1; continue
                if c == 'u':
                    m = re.match(r'u\{([0-9a-fA-F]+)\}', src[k:])
                    if m: buf.append(chr(int(m.group(1),16))); j = k + m.end(); continue
                if c == '\n' and multiline:
                    j = k+1
                    while j < n and src[j] in " \t": j += 1
                    continue
                buf.append(src[j:k+1]); j = k+1; continue
            buf.append(src[j]); j += 1
        raise ValueError(f'unterminated string in {self.fname} at line {self.lineno(pos)}')
    def scan_code(self, i, stack, until_close=False):
        """Scan code from i. If until_close, stop at the ')' closing the interpolation (returns its index)."""
        src = self.src; n = self.n
        stack = list(stack)
        base = len(stack)
        while i < n:
            c = src[i]
            if src.startswith('//', i):
                e = src.find('\n', i); i = n if e < 0 else e; continue
            if src.startswith('/*', i):
                depth = 1; k = i + 2
                while k < n and depth:
                    if src.startswith('/*', k): depth += 1; k += 2
                    elif src.startswith('*/', k): depth -= 1; k += 2
                    else: k += 1
                i = k; continue
            if c == '#' and re.match(r'#+"', src[i:]):
                h = 0
                while src[i+h] == '#': h += 1
                start = i
                e, parts, ml, interps = self.parse_string(i+h, h, stack)
                self.lits.append(dict(start=start, end=e, parts=parts, multiline=ml, stack=list(stack)))
                i = e; continue
            if c == '"':
                start = i
                e, parts, ml, interps = self.parse_string(i, 0, stack)
                self.lits.append(dict(start=start, end=e, parts=parts, multiline=ml, stack=list(stack)))
                i = e; continue
            if c in '([{':
                stack.append((c, i)); i += 1; continue
            if c in ')]}':
                if until_close and len(stack) == base and c == ')':
                    return i
                if len(stack) > base or not until_close:
                    if stack: stack.pop()
                i += 1; continue
            i += 1
        return i
    def run(self):
        self.scan_code(0, [])
        for l in self.lits:
            l['line'] = self.lineno(l['start'])
            l['endline'] = self.lineno(l['end']-1)
            l['cond'] = self.cond.get(l['line'], [])
            l['debug'] = is_debug_only(l['cond'])
        return self.lits


def kotlin_literals(src, static_text=False, chars=None):
    """Return (start, end, decoded text, raw) for strings and nested templates.

    When `chars` is a list, character literals outside strings are appended to
    it as (start, end, decoded character).
    """
    i = 0
    n = len(src)
    results = []

    def skip_block_comment(i):
        depth = 1
        i += 2
        while i < n and depth:
            if src.startswith("/*", i):
                depth += 1
                i += 2
            elif src.startswith("*/", i):
                depth -= 1
                i += 2
            else:
                i += 1
        return i

    def read_string(i):
        """i points at opening quote(s). Returns end index (after closing)."""
        raw = src.startswith('"""', i)
        start = i
        i += 3 if raw else 1
        buf = []
        while i < n:
            if raw:
                if src.startswith('"""', i):
                    # raw strings can end with extra quotes """"
                    j = i + 3
                    while j < n and src[j] == '"':
                        j += 1
                    buf.append(src[i:j - 3])
                    results.append((start, j, "".join(buf), True))
                    return j
            else:
                c = src[i]
                if c == "\\":
                    unicode_escape = re.match(r"\\u([0-9a-fA-F]{4})", src[i:])
                    if unicode_escape:
                        buf.append(chr(int(unicode_escape[1], 16)))
                        i += unicode_escape.end()
                        continue
                    escape = src[i:i + 2]
                    buf.append({r"\n": "\n", r"\t": "\t", r"\r": "\r", r"\b": "\b"}.get(escape, escape) if static_text else escape)
                    i += 2
                    continue
                if c == '"':
                    results.append((start, i + 1, "".join(buf), False))
                    return i + 1
                if c == "\n":
                    # unterminated; bail
                    results.append((start, i, "".join(buf), False))
                    return i
            if src.startswith("${", i):
                # template expression: scan code until matching }
                j = i + 2
                depth = 1
                while j < n and depth:
                    if src[j] == '"':
                        j = read_string(j)
                        continue
                    if src.startswith("//", j):
                        while j < n and src[j] != "\n":
                            j += 1
                        continue
                    if src.startswith("/*", j):
                        j = skip_block_comment(j)
                        continue
                    if src[j] == "'":
                        j = read_char(j)
                        continue
                    if src[j] == "{":
                        depth += 1
                    elif src[j] == "}":
                        depth -= 1
                    j += 1
                buf.append("${}" if static_text else "${" + src[i + 2:j - 1] + "}")
                i = j
                continue
            if static_text and src[i] == "$":
                identifier = re.match(r"\$[A-Za-z_][A-Za-z_0-9]*", src[i:])
                if identifier:
                    buf.append("${}")
                    i += identifier.end()
                    continue
            buf.append(src[i])
            i += 1
        return i

    def read_char(i):
        # 'x' or '\n' or 'ሴ'
        j = i + 1
        if j < n and src[j] == "\\":
            j += 2
            while j < n and src[j] != "'":
                j += 1
            return j + 1
        # could be a char literal
        if j + 1 < n and src[j + 1] == "'":
            return j + 2
        return i + 1

    while i < n:
        c = src[i]
        if src.startswith("//", i):
            while i < n and src[i] != "\n":
                i += 1
            continue
        if src.startswith("/*", i):
            i = skip_block_comment(i)
            continue
        if c == '"':
            i = read_string(i)
            continue
        if c == "'":
            end = read_char(i)
            if chars is not None and end > i + 2:
                body = src[i + 1:end - 1]
                escape = re.fullmatch(r"\\u([0-9a-fA-F]{4})", body)
                text = chr(int(escape[1], 16)) if escape else {r"\n": "\n", r"\t": "\t", r"\r": "\r"}.get(body, body.lstrip("\\"))
                chars.append((i, end, text))
            i = end
            continue
        i += 1
    return results


# ── 주석·문자열 지우기(CI 검사기 공용) ─────────────────────────────────────────────────────────
# 검사기 다섯이 같은 일을 한 벌씩 들고 있었다(`check-expected-refusal-codes`·`check-hangul-literals`·
# `check-input-sanitizers`·`check-paid-unlock-codes`·`check-sync-worker-unauthorized`). 갈래는 인자로 고른다.

def string_end(text, i):
    """`text[i]` 에서 시작한 문자열 리터럴이 끝난 다음 위치. 세 겹 따옴표(여러 줄 문자열)도 다룬다.
    닫히지 않은 한 줄 문자열은 줄 끝(줄바꿈 자리)에서 멈춘다 — 백틱(TS 템플릿)만 줄을 넘는다."""
    n = len(text)
    if text.startswith('"""', i):
        end = text.find('"""', i + 3)
        return n if end == -1 else end + 3
    quote = text[i]
    j = i + 1
    while j < n:
        if text[j] == "\\":
            j += 2
            continue
        if text[j] == quote:
            return j + 1
        if text[j] == "\n" and quote != "`":
            return j
        j += 1
    return n


def regex_end(text, i):
    """TS 정규식 리터럴 `/…/` 이 끝난 다음 위치(문자 클래스 안의 `/` 는 끝이 아니다)."""
    n = len(text)
    j = i + 1
    in_class = False
    while j < n:
        ch = text[j]
        if ch == "\\":
            j += 2
            continue
        if ch == "\n":
            return j
        if ch == "[":
            in_class = True
        elif ch == "]":
            in_class = False
        elif ch == "/" and not in_class:
            return j + 1
        j += 1
    return n


def blank_comments(text, nested=True, quotes="", blank_strings=False, regex_preceders=None):
    """주석(과 고르면 문자열)을 공백으로 지운다 — 줄바꿈과 글자 자리는 그대로라 줄 번호·오프셋이 맞는다.

    - `nested`: `/* /* */ */` 를 겹쳐 센다(Swift·Kotlin). 아니면 첫 `*/` 에서 닫는다.
    - `quotes`: 문자열로 읽는 따옴표들(`"` 가 있으면 `\"\"\"` 여러 줄 문자열도). 그 안의 `//`·`/*` 는 주석이 아니다.
      비우면 문자열을 모른다(이미 문자열을 지운 글을 넘길 때).
    - `blank_strings`: 문자열 리터럴도(따옴표째) 지운다. 아니면 건너뛰기만 한다.
    - `regex_preceders`: 주면 그 글자(또는 글의 처음) 뒤의 `/` 를 정규식 리터럴로 건너뛴다(TS).
    """
    out = list(text)
    n = len(text)

    def blank(start, end):
        for k in range(start, end):
            if out[k] != "\n":
                out[k] = " "

    def previous_significant(i):
        k = i - 1
        while k >= 0 and text[k] in " \t\r\n":
            k -= 1
        return text[k] if k >= 0 else ""

    i = 0
    while i < n:
        if text.startswith("//", i):
            end = text.find("\n", i)
            end = n if end == -1 else end
            blank(i, end)
            i = end
        elif text.startswith("/*", i):
            depth, j = 1, i + 2
            while j < n and depth > 0:
                if nested and text.startswith("/*", j):
                    depth += 1
                    j += 2
                elif text.startswith("*/", j):
                    depth -= 1
                    j += 2
                else:
                    j += 1
            blank(i, j)
            i = j
        elif text[i] in quotes:
            end = string_end(text, i)
            if blank_strings:
                blank(i, end)
            i = end
        elif regex_preceders is not None and text[i] == "/" and (
            previous_significant(i) in regex_preceders or previous_significant(i) == ""
        ):
            i = regex_end(text, i)
        else:
            i += 1
    return "".join(out)
