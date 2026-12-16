"""다른 회사 모델(GPT·Gemini)에 일을 맡기고 대화를 이어 가는 공용 도구.

사용:
  python ask.py --to gpt "질문"                      # 한 번 묻기
  python ask.py --to gpt --thread 리뷰1 "질문"        # 대화 이어 가기 (스레드에 기록)
  python ask.py --to gemini --thread 리뷰1 "GPT 의견에 반박해 줘"   # 같은 스레드를 다른 모델이 이어받음
  python ask.py --note --thread 리뷰1 "Claude의 의견: ..."          # Claude 발언만 스레드에 기록
  python ask.py --to gpt --file a.md --file b.py "이 두 파일 검토"   # 파일 내용 첨부
  echo "긴 질문" | python ask.py --to gpt -            # 표준 입력
  python ask.py --show --thread 리뷰1                  # 스레드 보기
옵션: --model 모델명, --out 답을 저장할 파일, --timeout 초(기본 600)

- GPT: OpenAI Codex CLI (ChatGPT 계정 로그인 사용, 읽기 전용 샌드박스, API 키 불필요)
- Gemini: Gemini CLI (`gemini`가 PATH에 있어야 함, 구글 계정 로그인)
- 스레드: ~/.claude/llm-bridge/threads/<이름>.jsonl, 화자(claude·gpt·gemini)별 발언이 쌓이고
  다음 요청에 대화 전체가 함께 전달되므로 모델끼리 서로의 의견을 보고 답할 수 있음
- 답은 표준 출력으로 나옴 (UTF-8)
"""
import argparse
import datetime as dt
import glob
import json
import os
import shutil
import subprocess
import sys

HOME = os.path.expanduser('~')
THREADS = os.path.join(HOME, '.claude', 'llm-bridge', 'threads')
MAX_FILE = 400_000  # 첨부 파일 하나당 최대 글자 수


def codex_exe() -> str | None:
    found = shutil.which('codex')
    if found:
        return found
    cands = glob.glob(os.path.join(os.environ.get('LOCALAPPDATA', ''), 'OpenAI', 'Codex', 'bin', '*', 'codex.exe'))
    return max(cands, key=os.path.getmtime) if cands else None


def gemini_exe() -> str | None:
    found = shutil.which('gemini') or shutil.which('gemini.cmd')
    if found:
        return found
    shim = os.path.join(os.environ.get('APPDATA', ''), 'npm', 'gemini.cmd')
    return shim if os.path.exists(shim) else None


def node_env() -> dict:
    # 앱이 Node 설치 전에 켜졌으면 PATH에 Node가 없으므로 보탬
    env = dict(os.environ)
    extra = [r'C:\Program Files\nodejs', os.path.join(os.environ.get('APPDATA', ''), 'npm')]
    env['PATH'] = os.pathsep.join([d for d in extra if os.path.isdir(d)] + [env.get('PATH', '')])
    return env


def load(thread: str) -> list[dict]:
    p = os.path.join(THREADS, f'{thread}.jsonl')
    if not os.path.exists(p):
        return []
    with open(p, encoding='utf-8') as f:
        return [json.loads(x) for x in f if x.strip()]


def append(thread: str, who: str, text: str, model: str = '') -> None:
    os.makedirs(THREADS, exist_ok=True)
    rec = {'at': dt.datetime.now().isoformat(timespec='seconds'), 'who': who, 'model': model, 'text': text}
    with open(os.path.join(THREADS, f'{thread}.jsonl'), 'a', encoding='utf-8') as f:
        f.write(json.dumps(rec, ensure_ascii=False) + '\n')


def build_prompt(history: list[dict], to: str, msg: str) -> str:
    if not history:
        return msg
    lines = [
        f'아래는 Claude·GPT·Gemini가 함께 나눈 대화 기록임. 너는 "{to}"임.',
        '다른 모델의 의견에 동의하면 근거를 덧붙이고, 틀렸다고 보면 구체적으로 반박할 것.',
        '',
        '=== 대화 기록 ===',
    ]
    for h in history:
        lines.append(f'[{h["who"]}{" · " + h["model"] if h.get("model") else ""}] {h["text"]}')
        lines.append('')
    lines += ['=== 이번 요청 (claude) ===', msg]
    return '\n'.join(lines)


def run_gpt(prompt: str, model: str, timeout: int) -> tuple[str, str]:
    exe = codex_exe()
    if not exe:
        sys.exit('GPT 연결 불가: Codex CLI(codex.exe)를 찾지 못함. Codex 앱을 설치하고 ChatGPT 계정으로 로그인해야 함.')
    out = os.path.join(THREADS, f'.last_{os.getpid()}.txt')
    os.makedirs(THREADS, exist_ok=True)
    cmd = [exe, 'exec', '-s', 'read-only', '--skip-git-repo-check', '--ephemeral', '-o', out]
    if model:
        cmd += ['-m', model]
    cmd.append('-')
    r = subprocess.run(cmd, input=prompt.encode('utf-8'), capture_output=True, timeout=timeout, cwd=THREADS)
    log = r.stderr.decode('utf-8', 'replace') + r.stdout.decode('utf-8', 'replace')
    used = next((ln.split(':', 1)[1].strip() for ln in log.splitlines() if ln.strip().startswith('model:')), model or 'gpt')
    if r.returncode != 0 or not os.path.exists(out):
        sys.exit(f'GPT 호출 실패 (종료 코드 {r.returncode}):\n{log[-1500:]}')
    with open(out, encoding='utf-8') as f:
        text = f.read().strip()
    os.remove(out)
    return text, used


def run_gemini(prompt: str, model: str, timeout: int) -> tuple[str, str]:
    exe = gemini_exe()
    if not exe:
        sys.exit('Gemini 연결 불가: Gemini CLI가 설치되지 않음. 설치 뒤 사용자가 `gemini`를 한 번 실행해 구글 계정으로 로그인해야 함.')
    os.makedirs(THREADS, exist_ok=True)
    # 프롬프트는 표준 입력으로 (-p 값은 그 뒤에 덧붙음), plan = 읽기 전용(도구로 파일을 고치지 않음)
    cmd = [exe, '--approval-mode', 'plan', '-o', 'text']
    if model:
        cmd += ['-m', model]
    cmd += ['-p', ' ']
    r = subprocess.run(cmd, input=prompt.encode('utf-8'), capture_output=True, timeout=timeout, cwd=THREADS, env=node_env())
    if r.returncode != 0:
        sys.exit(f'Gemini 호출 실패 (종료 코드 {r.returncode}):\n{r.stderr.decode("utf-8", "replace")[-1500:]}')
    return r.stdout.decode('utf-8', 'replace').strip(), model or 'gemini'


def main() -> None:
    sys.stdout.reconfigure(encoding='utf-8')
    ap = argparse.ArgumentParser()
    ap.add_argument('message', nargs='?', default='')
    ap.add_argument('--to', choices=['gpt', 'gemini'])
    ap.add_argument('--thread')
    ap.add_argument('--file', action='append', default=[])
    ap.add_argument('--model', default='')
    ap.add_argument('--out')
    ap.add_argument('--timeout', type=int, default=600)
    ap.add_argument('--note', action='store_true', help='Claude 발언만 스레드에 기록')
    ap.add_argument('--show', action='store_true', help='스레드 내용 출력')
    a = ap.parse_args()

    if a.show:
        for h in load(a.thread or ''):
            print(f'--- [{h["who"]}{" · " + h["model"] if h.get("model") else ""}] {h["at"]}\n{h["text"]}\n')
        return
    msg = sys.stdin.read() if a.message == '-' else a.message
    for path in a.file:
        with open(path, encoding='utf-8', errors='replace') as f:
            body = f.read()
        if len(body) > MAX_FILE:
            body = body[:MAX_FILE] + f'\n…(이하 {len(body) - MAX_FILE}자 생략)'
        msg += f'\n\n=== 첨부: {os.path.basename(path)} ===\n{body}'
    if not msg.strip():
        sys.exit('보낼 내용이 없음')
    if a.note:
        if not a.thread:
            sys.exit('--note에는 --thread가 필요함')
        append(a.thread, 'claude', msg)
        print('기록함')
        return
    if not a.to:
        sys.exit('--to gpt 또는 --to gemini를 지정해야 함')

    history = load(a.thread) if a.thread else []
    prompt = build_prompt(history, a.to, msg)
    text, used = (run_gpt if a.to == 'gpt' else run_gemini)(prompt, a.model, a.timeout)
    if a.thread:
        append(a.thread, 'claude', msg)
        append(a.thread, a.to, text, used)
    if a.out:
        with open(a.out, 'w', encoding='utf-8') as f:
            f.write(text)
    print(text)


if __name__ == '__main__':
    main()
