#!/usr/bin/env python3
"""QA session validator (qa-skill-creator template v2).

Usage: python testcase/scripts/qa_validate.py <session_dir> [--strict]
Exit 0 = no errors (warnings allowed), 1 = errors (or warnings with --strict).
"""
import json
import os
import re
import sys

TC_STATUS = {"待执行", "通过", "失败", "待复测", "跳过", "阻塞"}
SESSION_STATUS = {"planning", "confirmed", "testing", "done"}
ID_ALIASES = ("session_id", "sessionId", "id")
CREATED_ALIASES = ("created_at", "createdAt")
FINISHED_ALIASES = ("finished_at", "finishedAt")
SECRET_RE = re.compile(r"arg_[0-9a-f]{8}-[0-9a-f-]{20,}")


def validate(session_dir):
    errors, warnings = [], []
    sj = os.path.join(session_dir, "session.json")
    md_path = os.path.join(session_dir, "testcases.md")
    if not os.path.isfile(sj):
        return ["missing session.json"], []
    try:
        with open(sj, encoding="utf-8") as f:
            data = json.load(f)
    except Exception as exc:  # noqa: BLE001
        return [f"invalid session.json: {exc}"], []
    if not isinstance(data, dict):
        return ["session.json must be an object"], []

    def pick(aliases, canonical):
        if canonical in data:
            return data[canonical]
        for key in aliases:
            if key != canonical and key in data:
                warnings.append(f"legacy field '{key}' should be '{canonical}'")
                return data[key]
        return None

    if not pick(ID_ALIASES, "session_id"):
        errors.append("missing session_id")
    if not pick(CREATED_ALIASES, "created_at"):
        errors.append("missing created_at")
    if not str(data.get("scope", "")).strip():
        errors.append("missing scope")
    status = data.get("status")
    if status not in SESSION_STATUS:
        errors.append(f"invalid session status: {status!r}")
    if status == "done" and not pick(FINISHED_ALIASES, "finished_at"):
        errors.append("status=done requires finished_at")
    if status == "confirmed" and not data.get("confirmed_by"):
        warnings.append("confirmed without confirmed_by (user / 预授权)")

    tcs = data.get("testcases")
    if not isinstance(tcs, dict) or not tcs:
        errors.append("testcases must be a non-empty object")
        tcs = {}
    for tc, value in tcs.items():
        if not isinstance(value, dict):
            errors.append(f"{tc}: testcase value must be an object")
            continue
        tc_status = value.get("status")
        if tc_status not in TC_STATUS:
            errors.append(f"{tc}: invalid status {tc_status!r}")
        actual = value.get("actualResult")
        if tc_status != "待执行":
            if not isinstance(actual, str) or not actual.strip():
                errors.append(f"{tc}: '{tc_status}' requires non-empty actualResult")
        if "errorDescription" in value:
            desc = value["errorDescription"]
            if not isinstance(desc, str) or not desc.strip():
                errors.append(f"{tc}: errorDescription must be omitted or non-empty (empty string not allowed)")
            elif tc_status == "通过":
                errors.append(f"{tc}: passing testcase should not have errorDescription (use attempts for retest history)")
        if tc_status in ("跳过", "阻塞"):
            if not str(value.get("errorDescription", "")).strip():
                errors.append(f"{tc}: '{tc_status}' requires non-empty errorDescription")
        if "attempts" in value and not isinstance(value["attempts"], list):
            errors.append(f"{tc}: attempts must be an array")
        for field in ("actualResult", "errorDescription"):
            if isinstance(value.get(field), str) and SECRET_RE.search(value[field]):
                errors.append(f"{tc}: possible plaintext secret in {field}")
    if SECRET_RE.search(json.dumps(data, ensure_ascii=False)):
        errors.append("possible plaintext key/token in session.json")

    if not os.path.isfile(md_path):
        warnings.append("missing testcases.md")
    else:
        with open(md_path, encoding="utf-8") as f:
            md = f.read()
        overview_ids = set(re.findall(r"^\|\s*(TC-[0-9A-Za-z-]+)\s*\|", md, re.M))
        json_ids = set(tcs.keys())
        if overview_ids != json_ids:
            only_json = sorted(json_ids - overview_ids)
            only_md = sorted(overview_ids - json_ids)
            errors.append(
                f"testcases.md overview ids != session.json testcases (json-only={only_json}, md-only={only_md})"
            )
        if "覆盖矩阵" not in md:
            warnings.append("testcases.md missing 覆盖矩阵 section")
        if "前置与夹具" not in md:
            warnings.append("testcases.md missing 前置与夹具 section")
        if "测试方式" in md:
            warnings.append("testcases.md uses legacy label 测试方式 (should be 测试通道)")
    return errors, warnings


def main(argv):
    args = [a for a in argv[1:] if not a.startswith("--")]
    strict = "--strict" in argv
    if not args:
        print("usage: qa_validate.py <session_dir> [--strict]")
        return 2
    rc = 0
    for session_dir in args:
        errors, warnings = validate(session_dir)
        label = os.path.basename(os.path.normpath(session_dir))
        print(f"[{label}] errors={len(errors)} warnings={len(warnings)}")
        for item in errors:
            print("  ERROR:", item)
        for item in warnings:
            print("  WARN:", item)
        if errors or (strict and warnings):
            rc = 1
    return rc


if __name__ == "__main__":
    sys.exit(main(sys.argv))
