// 비밀값으로 보이는 곳을 찾아 가린다. 값은 어디에도 내보내지 않고 개수만 알린다.
// 화면에 글을 보여 줄 때, 에이전트에게 본문을 넘길 때, 올리기 전에 거를 때 쓴다.
export const MASK = '‹가림›';

const SHAPES = [
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
  /\bsk-ant-[A-Za-z0-9_-]{16,}/g,
  /\bsk-[A-Za-z0-9_-]{20,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{30,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{30,}/g,
  /\bglpat-[A-Za-z0-9_-]{20,}/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{35}\b/g,
  /\bops_[A-Za-z0-9_-]{40,}/g,
  /\bhf_[A-Za-z0-9]{30,}/g,
  /\bnpm_[A-Za-z0-9]{36}\b/g,
  /\bsbp_[A-Za-z0-9]{30,}/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{6,}/g,
];
// 주소 안의 계정:암호@ 부분
const CREDS_IN_URL = /\b([a-z][a-z0-9+.-]*:\/\/)([^\s:@/]+):([^\s@/]+)@/gi;

const WORD = '(?:비밀\\s?번호|비번|암호|패스워드|pass(?:word|wd|phrase)?|pwd|secret|시크릿|token|토큰|api[\\s_-]?key|access[\\s_-]?key|private[\\s_-]?key|client[\\s_-]?secret|auth[\\s_-]?key|인증\\s?키|복구\\s?키|recovery[\\s_-]?(?:key|code))';
// "비밀번호: 값", "TOKEN=값", "| 비밀번호 | 값 |" 꼴
const PAIR = new RegExp(`(${WORD}[^\\n:=|]{0,24}?\\s*(?:[:=]|\\|)\\s*[\`"']?)([^\\s|,;\`"'<>]{6,})`, 'gi');

function looksSecret(v) {
  if (/[가-힣ㄱ-ㅎ]/.test(v)) return false;                 // 한글 설명
  if (/^(https?:|op:|file:|\/|~\/|\.\/|\$\{?[A-Za-z_]+\}?$)/.test(v)) return false; // 주소, 경로, 1Password 참조, 변수
  if (/^[*x•·.\-_]+$/i.test(v)) return false;               // 이미 가린 것
  if (/^(none|null|true|false|undefined|string|required|optional|your[_-].*|changeme|example.*)$/i.test(v)) return false;
  if (/^[\d,.:%]+$/.test(v)) return false;                  // 숫자뿐
  if (/^process\.env|^os\.environ|^env\./.test(v)) return false;
  const letters = /[A-Za-z]/.test(v);
  const others = /[0-9!@#$%^&*+=_\-]/.test(v);
  return letters && others;
}

export function scan(text) {
  let count = 0;
  let out = String(text ?? '');
  for (const re of SHAPES) out = out.replace(re, () => { count += 1; return MASK; });
  out = out.replace(CREDS_IN_URL, (m, scheme, user) => { count += 1; return `${scheme}${user}:${MASK}@`; });
  out = out.replace(PAIR, (m, head, value) => {
    if (value.includes(MASK) || !looksSecret(value)) return m;
    count += 1;
    return head + MASK;
  });
  return { count, text: out };
}

export const mask = (text) => scan(text).text;
