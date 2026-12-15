/**
 * 관리자 콘솔 광고 수익의 **읽기 허용**을 한 번 받는다(`docs/spec/admin-console.md` 「광고 수익」).
 *
 * AdMob API 는 서비스 계정을 받지 않는다 — AdMob 계정 주인이 브라우저에서 한 번 허용해야 한다. 이 스크립트는
 *  1) `.dev.vars.<env>` 의 `ADMOB_REPORT_CLIENT_ID`·`ADMOB_REPORT_CLIENT_SECRET`(Google Cloud 의 OAuth 클라이언트 — 데스크톱 앱)를 읽고
 *  2) 이 컴퓨터의 임시 포트로 돌아오는 허용 주소를 띄운 뒤(범위 `admob.readonly` — 읽기 전용)
 *  3) 받은 갱신 토큰을 **화면에 찍지 않고** 넘긴 `.dev.vars.*` 파일들의 `ADMOB_REPORT_REFRESH_TOKEN` 에 적는다.
 * 그다음 `npm run secrets:sync:{dev,prod}` 로 워커에 올린다.
 *
 * 사용: npx tsx scripts/admob-report-auth.ts .dev.vars.prod [.dev.vars.dev]
 * ⚠ OAuth 동의 화면이 '테스트' 상태면 갱신 토큰이 7일 뒤 만료된다 — '프로덕션' 으로 게시해 둔다.
 */
import { createServer } from 'node:http';
import { readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';

const files = process.argv.slice(2);
if (files.length === 0) {
  console.error('사용: npx tsx scripts/admob-report-auth.ts .dev.vars.prod [.dev.vars.dev]');
  process.exit(1);
}

function readVar(file: string, key: string): string {
  const line = readFileSync(file, 'utf8')
    .split('\n')
    .find((l) => l.startsWith(`${key}=`));
  return (line?.slice(key.length + 1) ?? '').trim().replace(/^"(.*)"$/, '$1');
}

function writeVar(file: string, key: string, value: string): void {
  const lines = readFileSync(file, 'utf8').split('\n');
  const i = lines.findIndex((l) => l.startsWith(`${key}=`));
  if (i >= 0) lines[i] = `${key}=${value}`;
  else lines.push(`${key}=${value}`);
  writeFileSync(file, lines.join('\n'));
}

const clientId = readVar(files[0]!, 'ADMOB_REPORT_CLIENT_ID');
const clientSecret = readVar(files[0]!, 'ADMOB_REPORT_CLIENT_SECRET');
if (!clientId || !clientSecret) {
  console.error(`${files[0]} 에 ADMOB_REPORT_CLIENT_ID·ADMOB_REPORT_CLIENT_SECRET 을 먼저 넣어 주세요.`);
  process.exit(1);
}

const state = randomBytes(16).toString('hex');
const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  if (url.pathname !== '/callback') {
    res.writeHead(404).end();
    return;
  }
  const done = (status: number, text: string, code: number) => {
    res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8' }).end(text);
    server.close();
    process.exitCode = code;
  };
  if (url.searchParams.get('state') !== state || !url.searchParams.get('code')) {
    done(400, '허용을 받지 못했어요. 터미널에서 다시 시작해 주세요.', 1);
    console.error('허용을 받지 못했어요:', url.searchParams.get('error') ?? 'state 불일치');
    return;
  }
  const redirect = `http://127.0.0.1:${(server.address() as { port: number }).port}/callback`;
  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code: url.searchParams.get('code')!,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirect,
    }).toString(),
  });
  const body = (await tokenRes.json().catch(() => ({}))) as { refresh_token?: string; error?: string };
  if (!tokenRes.ok || !body.refresh_token) {
    done(500, '토큰을 받지 못했어요. 터미널을 확인해 주세요.', 1);
    console.error(`토큰 교환 실패(${tokenRes.status}): ${body.error ?? '갱신 토큰이 없어요'}`);
    return;
  }
  for (const file of files) {
    writeVar(file, 'ADMOB_REPORT_REFRESH_TOKEN', body.refresh_token);
    console.log(`적었어요: ${file} (ADMOB_REPORT_REFRESH_TOKEN, 값은 찍지 않아요)`);
  }
  done(200, '허용됐어요. 이 창은 닫아도 돼요.', 0);
});

server.listen(0, '127.0.0.1', () => {
  const port = (server.address() as { port: number }).port;
  const auth = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  auth.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: `http://127.0.0.1:${port}/callback`,
    response_type: 'code',
    scope: 'https://www.googleapis.com/auth/admob.readonly',
    access_type: 'offline',
    prompt: 'consent',
    state,
  }).toString();
  console.log('AdMob 계정으로 로그인한 브라우저에서 아래 주소를 열어 "허용" 을 눌러 주세요:\n');
  console.log(auth.toString());
  if (process.env.ADMOB_AUTH_OPEN === '1') execFile('open', [auth.toString()]);
});
