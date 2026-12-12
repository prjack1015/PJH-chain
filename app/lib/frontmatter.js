// 글 맨 위의 머리말(--- 사이의 줄)을 읽고 쓴다. YAML 가운데 이 저장소들이 쓰는 꼴만 다룬다.
// 값 하나(key: value), 한 줄 목록(key: [a, b]), 여러 줄 목록(key: 다음 줄부터 "  - 값").

const OPEN = /^﻿?---[ \t]*\r?\n/;

export function split(text) {
  const src = String(text ?? '');
  const m = OPEN.exec(src);
  if (!m) return { has: false, raw: '', body: src, data: {} };
  const rest = src.slice(m[0].length);
  const end = /(^|\n)---[ \t]*(\r?\n|$)/.exec(rest);
  if (!end) return { has: false, raw: '', body: src, data: {} };
  const raw = rest.slice(0, end.index);
  const body = rest.slice(end.index + end[0].length);
  return { has: true, raw, body, data: parse(raw) };
}

function unquote(v) {
  const s = v.trim();
  if (s.length >= 2 && s[0] === '"' && s[s.length - 1] === '"') {
    try { return JSON.parse(s); } catch { return s.slice(1, -1); }
  }
  if (s.length >= 2 && s[0] === "'" && s[s.length - 1] === "'") return s.slice(1, -1).replace(/''/g, "'");
  return s;
}

function splitInline(inner) {
  const out = [];
  let cur = '';
  let quote = '';
  for (const ch of inner) {
    if (quote) { cur += ch; if (ch === quote) quote = ''; continue; }
    if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
    if (ch === ',') { out.push(cur); cur = ''; continue; }
    cur += ch;
  }
  if (cur.trim()) out.push(cur);
  return out.map(unquote).filter((s) => s.length);
}

export function parse(raw) {
  const data = {};
  let key = null;
  for (const line of String(raw).split(/\r?\n/)) {
    if (!line.trim() || /^\s*#/.test(line)) continue;
    const item = /^\s+-\s+(.*)$/.exec(line);
    if (item && key) {
      if (!Array.isArray(data[key])) data[key] = data[key] === '' || data[key] == null ? [] : [data[key]];
      data[key].push(unquote(item[1]));
      continue;
    }
    const kv = /^([^\s:#][^:]*?):(?:\s+(.*))?$/.exec(line);
    if (kv && !/^\s/.test(line)) {
      key = kv[1].trim();
      const v = (kv[2] ?? '').trim();
      if (v.startsWith('[') && v.endsWith(']')) data[key] = splitInline(v.slice(1, -1));
      else data[key] = unquote(v);
      continue;
    }
    // 들여 쓴 그 밖의 줄은 앞 값에 이어 붙인다
    if (key && typeof data[key] === 'string') data[key] = (data[key] + ' ' + line.trim()).trim();
  }
  return data;
}

const PLAIN = /^[0-9A-Za-z가-힣_.~/-][0-9A-Za-z가-힣_.~/ -]*$/;
function scalar(v) {
  const s = String(v);
  if (s === '') return '""';
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  if (PLAIN.test(s) && !/^(true|false|null|yes|no|on|off|~)$/i.test(s) && !/^[\d.]+$/.test(s) && !s.endsWith(' ')) return s;
  return JSON.stringify(s);
}
// 늘 따옴표로 싸서 적을 값
export const quoted = (s) => ({ quoted: JSON.stringify(String(s)) });
function line(key, value) {
  if (value && typeof value === 'object' && typeof value.quoted === 'string') return [`${key}: ${value.quoted}`];
  if (Array.isArray(value)) {
    if (!value.length) return [`${key}: []`];
    return [`${key}:`, ...value.map((v) => `  - ${JSON.stringify(String(v))}`)];
  }
  return [`${key}: ${scalar(value)}`];
}

export function build(data) {
  const lines = [];
  for (const [k, v] of Object.entries(data)) if (v !== undefined && v !== null) lines.push(...line(k, v));
  return `---\n${lines.join('\n')}\n---\n`;
}

// 머리말의 몇 칸만 바꾼다. 다른 줄은 글자 그대로 둔다. 머리말이 없으면 새로 붙인다
export function setFields(text, fields) {
  const src = String(text ?? '');
  const parts = split(src);
  if (!parts.has) return build(fields) + (src.startsWith('\n') ? '' : '\n') + src;
  const lines = parts.raw.split(/\r?\n/);
  for (const [key, value] of Object.entries(fields)) {
    const at = lines.findIndex((l) => l.startsWith(key + ':'));
    const fresh = line(key, value);
    if (at === -1) { lines.push(...fresh); continue; }
    let end = at + 1;
    while (end < lines.length && /^\s+(-\s|\S)/.test(lines[end]) && /^\s/.test(lines[end])) end += 1;
    lines.splice(at, end - at, ...fresh);
  }
  return `---\n${lines.join('\n')}\n---\n${parts.body}`;
}

// 머리말에서 몇 칸을 뺀다(여러 줄 목록이면 그 줄들까지). 다른 줄은 글자 그대로 둔다
export function dropFields(text, keys) {
  const src = String(text ?? '');
  const parts = split(src);
  if (!parts.has) return src;
  const lines = parts.raw.split(/\r?\n/);
  for (const key of keys) {
    const at = lines.findIndex((l) => l.startsWith(key + ':'));
    if (at === -1) continue;
    let end = at + 1;
    while (end < lines.length && /^\s/.test(lines[end])) end += 1;
    lines.splice(at, end - at);
  }
  return `---\n${lines.join('\n')}\n---\n${parts.body}`;
}

// 글의 제목: 머리말의 title, 없으면 본문의 첫 제목 줄, 없으면 첫 줄
export function titleOf(text, fallback = '') {
  const { data, body } = split(text);
  if (typeof data.title === 'string' && data.title.trim()) return data.title.trim();
  const h = /^#{1,3}\s+(.+?)\s*#*\s*$/m.exec(body);
  if (h) return h[1].trim();
  const first = body.split(/\r?\n/).find((l) => l.trim());
  if (first) return first.replace(/^[#>*\-\s]+/, '').trim().slice(0, 80);
  return fallback;
}
