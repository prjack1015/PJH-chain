"""PJHbrain 기계 점검: 머리말, 링크, 목차 일치, 출처 표기가 가리키는 절이 원본에 있는지.

쓰는 법: python3 brain_check.py "<브레인 루트>"
문제가 없으면 마지막 줄에 "문제 없음"이라고 찍는다.

브레인을 만든 세션의 brain_check.py(2026-12-01 18:43 판)를 그대로 복사한 것이다. PJH chain이 올린 뒤에 돌린다.
원본과 다른 곳은 한 군데다. 원본에 `##` 제목이 하나도 없으면 글 전체를 1절로 본다(§1만 받는다).
제목 없는 짧은 글을 올릴 때 걸리지 않게 하려는 것이고, 번호 없는 원본의 출처 표기와 마찬가지로 본인 확인 전의 임시 약속이다.
"""
import os
import re
import sys

root = sys.argv[1]
problems = []
md_files = []
for dp, dn, fn in os.walk(root):
    for f in fn:
        if f.endswith(".md"):
            md_files.append(os.path.join(dp, f))

REQ = ["type", "created", "tags", "status", "source"]
FM = re.compile(r"---\n(.*?)\n---\n", re.S)
RAW = os.path.join("10_knowledge", "raw") + os.sep

for p in sorted(md_files):
    rel = os.path.relpath(p, root)
    base = os.path.basename(p)
    text = open(p, encoding="utf-8").read()
    # 원본 방의 본문: 규칙 문서와 카드가 아닌 것
    raw_body = rel.startswith(RAW) and base not in ("CLAUDE.md", "_source.md")
    has_card = os.path.exists(os.path.join(os.path.dirname(p), "_source.md"))
    skip_fm = (
        base in ("CLAUDE.md", "SKILL.md")
        or rel.startswith("00_inbox" + os.sep)  # 입구에 있는 것은 넣기 전이라 보지 않는다
        or (raw_body and has_card)  # 폴더로 된 원본은 머리말이 카드(_source.md)에 있다
    )
    if not skip_fm:
        m = FM.match(text)
        if not m:
            problems.append(f"머리말 없음: {rel}")
        else:
            for k in REQ:
                if not re.search(rf"^{k}:", m.group(1), re.M):
                    problems.append(f"머리말 {k} 없음: {rel}")
            if raw_body and re.search(r"^(inbox|from|placed):", m.group(1), re.M):
                problems.append(f"입구의 줄(inbox, from, placed)이 원본에 남아 있음: {rel}")
    if raw_body:
        continue  # 원본의 본문에 있는 링크는 원문 그대로라 보지 않는다
    body = re.sub(r"```.*?```", "", text, flags=re.S)
    body = re.sub(r"`[^`\n]*`", "", body)  # 본문 속 코드 표기 안의 예시 링크는 보지 않는다
    for m in re.finditer(r"\[[^\]]*\]\(<?([^)>]+)>?\)", body):
        target = m.group(1).split("#")[0]
        if not target or re.match(r"https?://", target):
            continue
        tp = os.path.normpath(os.path.join(os.path.dirname(p), target))
        if not os.path.exists(tp):
            problems.append(f"깨진 링크: {rel} -> {target}")

k = os.path.join(root, "10_knowledge")
wiki_root = os.path.join(k, "wiki")
checked_cites = 0
topics = []
for topic in sorted(os.listdir(wiki_root)):
    td = os.path.join(wiki_root, topic)
    if not os.path.isdir(td):
        continue
    topics.append(topic)
    idx_path = os.path.join(td, "INDEX.md")
    if not os.path.exists(idx_path):
        problems.append(f"주제 목차 없음: {topic}/INDEX.md")
        continue
    idx = open(idx_path, encoding="utf-8").read()
    pages = sorted(f for f in os.listdir(td) if f.endswith(".md") and f != "INDEX.md")
    for f in pages:
        t = open(os.path.join(td, f), encoding="utf-8").read()
        fmm = FM.match(t)
        if not fmm:
            continue  # 머리말 없음은 위에서 이미 적었다
        fm = fmm.group(1)
        sm = re.search(r"^summary: (.*)$", fm, re.M)
        qm = re.search(r"^> (.*)$", t, re.M)
        if not sm:
            problems.append(f"머리말 summary 없음: {topic}/{f}")
        elif not qm or sm.group(1).strip() != qm.group(1).strip():
            problems.append(f"한 줄 설명 불일치(본문): {topic}/{f}")
        elif sm.group(1).strip() not in idx:
            problems.append(f"한 줄 설명 불일치(목차): {topic}/{f}")
        n = t.count("\n")
        m = re.search(rf"\({re.escape(f)}\) \|.*\| (\d+) \|", idx)
        if not m:
            problems.append(f"목차에 없음: {topic}/{f}")
        elif int(m.group(1)) != n:
            problems.append(f"줄 수 불일치: {topic}/{f} 실제 {n}, 목차 {m.group(1)}")
        # 머리말 source 경로와 출처 단의 번호
        src = {}
        for s in re.findall(r"^  - (raw/\S+)$", fm, re.M):
            if not os.path.exists(os.path.join(k, s)):
                problems.append(f"source 경로 없음: {topic}/{f} -> {s}")
        for key, path in re.findall(r"^- (\d\d) = \[([^\]]+)\]", t, re.M):
            src[key] = os.path.join(k, path)
        # 핵심 개수와 출처
        core = re.search(r"## 핵심\n(.*?)\n## ", t, re.S)
        lines = re.findall(r"^\d+\. .*$", core.group(1), re.M) if core else []
        if len(lines) > 5:
            problems.append(f"핵심 {len(lines)}개: {topic}/{f}")
        for line in lines:
            if not re.search(r"\[\d\d §", line):
                problems.append(f"출처 없는 핵심: {topic}/{f}: {line[:40]}")
        # 출처 표기 [05 §2 · ...], [04 §1, §6 · ...], [01 §3, 02 §4]
        for br in re.findall(r"\[(\d\d §[^\]]*)\]", t):
            head = br.split("·")[0]
            key = None
            for part in head.split(","):
                part = part.strip()
                mm = re.match(r"(?:(\d\d) )?§(\d+)$", part)
                if not mm:
                    problems.append(f"출처 표기 모양이 다름: {topic}/{f}: [{br}]")
                    continue
                key = mm.group(1) or key
                sec = mm.group(2)
                checked_cites += 1
                if key not in src:
                    problems.append(f"출처 단에 없는 번호 {key}: {topic}/{f}: [{br}]")
                    continue
                if not os.path.exists(src[key]):
                    problems.append(f"출처 단이 가리키는 원본 없음 {key}: {topic}/{f}")
                    continue
                raw = open(src[key], encoding="utf-8").read()
                if re.search(rf"^## {sec}\. ", raw, re.M):
                    continue
                heads = re.findall(r"^## .*$", raw, re.M)
                numbered = [h for h in heads if re.match(r"## \d+\. ", h)]
                # 절에 번호가 없는 원본은 `##` 제목의 차례를 절 번호로 본다 (2026-12-01의 안, 본인 확인 전)
                if not numbered and 1 <= int(sec) <= max(1, len(heads)):
                    continue
                problems.append(f"원본 {key}에 {sec}절 없음: {topic}/{f}: [{br}]")
    for m in re.finditer(r"\]\(([a-z0-9-]+\.md)\)", idx):
        if m.group(1) not in pages:
            problems.append(f"목차가 가리키는 파일 없음: {topic}/{m.group(1)}")

# 전체 목차에 주제가 다 있는지
total_idx = open(os.path.join(k, "INDEX.md"), encoding="utf-8").read()
for topic in topics:
    if f"wiki/{topic}/INDEX.md" not in total_idx:
        problems.append(f"전체 목차에 없는 주제: {topic}")

print(f"본 파일 {len(md_files)}개, 확인한 출처 표기 {checked_cites}개")
print("문제 없음" if not problems else "\n".join(problems))
