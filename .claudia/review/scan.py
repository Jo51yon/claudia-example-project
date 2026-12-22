#!/usr/bin/env python3
"""Claudia repo review: turn the scanners' output and the repo's structure into one findings file.

Runs in the project's own GitHub Actions (claudia-review.yml). Deterministic only: no model, no AI tokens, no network.
Inputs (each optional; a missing file means that scanner did not run and is reported as such):
  gitleaks.json   gitleaks detect --redact --report-format json   (secrets over the whole history)
  osv.json        osv-scanner --format json                        (known-vulnerable dependencies)
  semgrep.json    semgrep scan --json                              (code security patterns, OSS rules)
Output: findings.json  {findings: [...], scores: {area: 0-100}, counts: {severity: n}, scanners: {name: ran|absent}}

A finding: fingerprint (stable across runs, so a later review can close it), rule, area, severity, title, detail, path,
gate (the Claudia check it would fail). Secrets are never written out: gitleaks runs with --redact and only the rule,
file, line and commit are kept.
"""
import fnmatch
import hashlib
import json
import os
import re
import subprocess
import sys

AREAS = ["secrets", "dependencies", "code-security", "tests", "docs", "governance", "licences"]
PENALTY = {"critical": 40, "high": 15, "medium": 5, "low": 1, "info": 0}
HOOKS = ["ltm_first_gate", "claim_gate", "ask_gate", "brief_gate", "egress_signpost", "supabase_write_route"]
GOVERNANCE_FILES = [
    (".github/workflows/claudia-gates.yml", "high", "The Claudia gates workflow is not installed, so no PR is checked against the ledger"),
    (".claudia/project.json", "medium", "The Claudia project config (integration branch, code-map excludes) is missing"),
    ("CLAUDE.md", "medium", "The standing rules file for agent sessions is missing"),
    (".claude/settings.json", "medium", "The session hooks are not wired for agent sessions"),
    ("docs/source-code-map.md", "medium", "There is no source-code map"),
]
NOT_FEATURES = {"components", "component", "lib", "libs", "utils", "util", "hooks", "types", "styles", "assets", "shared",
                "common", "test", "tests", "__tests__", "api", "services", "service", "store", "stores", "context", "contexts",
                "config", "constants", "helpers", "i18n", "locales", "public", "static", "vendor", "ui", "layouts", "layout"}
FEATURE_ROOTS = ["src/features", "src/pages", "src/app", "src/modules", "src"]


def fp(*parts):
    return hashlib.sha256("|".join(str(p) for p in parts).encode()).hexdigest()[:32]


def finding(rule, area, severity, title, path=None, detail=None, gate=None, key=None):
    return {"fingerprint": fp(rule, path or "", key or ""), "rule": rule, "area": area, "severity": severity,
            "title": title[:300], "detail": (detail or "")[:2000], "path": path, "gate": gate}


def load(path):
    try:
        with open(path, encoding="utf-8") as f:
            text = f.read().strip()
        return json.loads(text) if text else None
    except (OSError, ValueError):
        return None


# --- scanners ------------------------------------------------------------------------------------------------------------
def from_gitleaks(data):
    out = []
    for leak in data or []:
        rule = leak.get("RuleID") or "secret"
        path = leak.get("File")
        commit = (leak.get("Commit") or "")[:10]
        out.append(finding(f"gitleaks.{rule}", "secrets", "critical", f"Secret in the code or its history ({rule})", path,
                           f"commit {commit or '?'}, line {leak.get('StartLine', '?')}. The value is redacted here; treat it as "
                           "exposed: rotate it, then remove it from the code and the history.",
                           "secret-scan", key=leak.get("Fingerprint") or f"{commit}:{leak.get('StartLine')}"))
    return out


def _cvss_band(score):
    if score >= 9:
        return "critical"
    if score >= 7:
        return "high"
    if score >= 4:
        return "medium"
    return "low"


def _osv_severity(vuln, groups):
    for g in groups or []:
        if vuln.get("id") in (g.get("ids") or []) and g.get("max_severity"):
            try:
                return _cvss_band(float(g["max_severity"]))
            except ValueError:
                pass
    text = str((vuln.get("database_specific") or {}).get("severity", "")).lower()
    return {"critical": "critical", "high": "high", "moderate": "medium", "medium": "medium", "low": "low"}.get(text, "medium")


def from_osv(data):
    out = []
    order = ["critical", "high", "medium", "low", "info"]
    for res in (data or {}).get("results", []):
        src = (res.get("source") or {}).get("path")
        for pkg in res.get("packages", []):
            p = pkg.get("package") or {}
            vulns = pkg.get("vulnerabilities") or []
            if not vulns:
                continue
            sev = min((_osv_severity(v, pkg.get("groups")) for v in vulns), key=order.index)
            ids = sorted({v.get("id") for v in vulns if v.get("id")})
            name = f"{p.get('name')}@{p.get('version')}"
            out.append(finding(f"osv.{p.get('ecosystem', 'pkg')}", "dependencies", sev,
                               f"{name} has {len(ids)} known vulnerabilit{'y' if len(ids) == 1 else 'ies'}", src,
                               "Advisories: " + ", ".join(ids[:12]) + (" ..." if len(ids) > 12 else ""), "dependency-scan",
                               key=name))
    return out


def from_semgrep(data):
    out = []
    sev = {"ERROR": "high", "WARNING": "medium", "INFO": "low"}
    for r in (data or {}).get("results", []):
        extra = r.get("extra") or {}
        check = r.get("check_id", "semgrep")
        short = check.split(".")[-1]
        line = (r.get("start") or {}).get("line")
        out.append(finding(f"semgrep.{short}", "code-security", sev.get(extra.get("severity"), "medium"),
                           f"{short}: {(extra.get('message') or '').strip()[:200]}", r.get("path"),
                           f"line {line}; rule {check}", "code-scan", key=hashlib.sha256((extra.get("lines") or str(line)).encode()).hexdigest()[:16]))
    return out


# --- structure -----------------------------------------------------------------------------------------------------------
def tracked_files(root):
    try:
        out = subprocess.run(["git", "-C", root, "ls-files"], capture_output=True, text=True, check=True).stdout
        return [l for l in out.splitlines() if l]
    except (OSError, subprocess.CalledProcessError):
        files = []
        for d, _, names in os.walk(root):
            if "/.git" in d or d.endswith(".git"):
                continue
            files += [os.path.relpath(os.path.join(d, n), root) for n in names]
        return files


def project_config(root):
    return load(os.path.join(root, ".claudia/project.json")) or {}


def features(files):
    """Feature slugs: folders under the first feature root that exists, minus framework folders, plus every test script."""
    dirs = set()
    for base in FEATURE_ROOTS:
        sub = {f[len(base) + 1:].split("/")[0] for f in files if f.startswith(base + "/") and "/" in f[len(base) + 1:]}
        sub = {s for s in sub if s and s.lower() not in NOT_FEATURES and not s.startswith((".", "_"))}
        if sub:
            dirs = sub
            break
    scripts = {os.path.basename(f)[:-3] for f in files if f.startswith("testing/scripts/") and f.endswith(".md")}
    return {re.sub(r"[^a-z0-9-]+", "-", d.lower()).strip("-") for d in dirs} | scripts


def from_structure(root, files):
    out = []
    have = set(files)
    for path, sev, title in GOVERNANCE_FILES:
        if path not in have:
            out.append(finding("structure.missing-file", "governance", sev, title, path, gate="claudia-gates"))
    missing_hooks = [h for h in HOOKS if f"scripts/hooks/{h}.py" not in have]
    if missing_hooks:
        out.append(finding("structure.session-hooks", "governance", "medium",
                           f"{len(missing_hooks)} of 6 session hooks are missing", "scripts/hooks",
                           "Missing: " + ", ".join(missing_hooks), "claudia-gates"))

    # source-code map coverage (the claudia-gates code-map rule)
    cfg = project_config(root)
    excludes = (cfg.get("code_map") or {}).get("exclude") or []
    map_path = os.path.join(root, "docs/source-code-map.md")
    if os.path.exists(map_path):
        text = open(map_path, encoding="utf-8").read()
        lock = re.compile(r"(^|/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb|poetry\.lock|Cargo\.lock|go\.sum)$")
        needed = [f for f in files if not f.startswith(("docs/", ".github/")) and not lock.search(f)
                  and not any(fnmatch.fnmatch(f, g) for g in excludes)]
        unlisted = [f for f in needed if not re.search(r"(?<![\w./-])" + re.escape(f) + r"(?![\w./-])", text)]
        if unlisted:
            out.append(finding("structure.code-map", "docs", "medium",
                               f"{len(unlisted)} of {len(needed)} tracked files are not in the source-code map",
                               "docs/source-code-map.md", "First unlisted: " + ", ".join(unlisted[:20]), "claudia-gates code-map"))

    feats = features(files)
    docs = [f for f in files if f.startswith("docs/") and f.endswith(".md")]
    for slug in sorted(feats):
        if f"testing/scripts/{slug}.md" not in have:
            out.append(finding("structure.test-script", "tests", "medium", f"Feature '{slug}' has no developer-authored test script",
                               f"testing/scripts/{slug}.md", gate="develop-done: test_script_committed"))
        if f"testing/rig/manifests/{slug}.json" not in have:
            out.append(finding("structure.rig-manifest", "tests", "medium", f"Feature '{slug}' has no rig manifest",
                               f"testing/rig/manifests/{slug}.json", gate="develop-done: rig_manifest_registered"))
        if not any(slug in d.lower() for d in docs):
            out.append(finding("structure.design-doc", "docs", "low", f"Feature '{slug}' has no design or doc under docs/",
                               f"docs/{slug}", gate="design-before-develop"))
    if not any(re.match(r"(?i)^readme(\.|$)", f) for f in files):
        out.append(finding("structure.readme", "docs", "low", "The repo has no README", "README.md", gate="documentation-gate"))
    if not any(re.match(r"(?i)^(licen[cs]e|copying)(\.|$)", f) for f in files):
        out.append(finding("structure.licence", "licences", "low", "The repo has no LICENCE file", "LICENSE"))
    pkg = load(os.path.join(root, "package.json"))
    if isinstance(pkg, dict) and not pkg.get("private") and not pkg.get("license"):
        out.append(finding("structure.package-licence", "licences", "low", "package.json declares no licence", "package.json"))
    return out


def scores(findings):
    s = {a: 100 for a in AREAS}
    for f in findings:
        s[f["area"]] = max(0, s[f["area"]] - PENALTY[f["severity"]])
    return s


def review(root, gitleaks=None, osv=None, semgrep=None):
    files = tracked_files(root)
    out = from_structure(root, files) + from_gitleaks(gitleaks) + from_osv(osv) + from_semgrep(semgrep)
    seen, findings = set(), []
    for f in out:  # one row per fingerprint
        if f["fingerprint"] not in seen:
            seen.add(f["fingerprint"])
            findings.append(f)
    counts = {k: sum(1 for f in findings if f["severity"] == k) for k in PENALTY}
    return {"findings": findings, "scores": scores(findings), "counts": counts, "files_reviewed": len(files),
            "scanners": {"gitleaks": "ran" if gitleaks is not None else "absent",
                         "osv-scanner": "ran" if osv is not None else "absent",
                         "semgrep": "ran" if semgrep is not None else "absent", "structure": "ran"}}


def main(argv):
    root = argv[1] if len(argv) > 1 else "."
    work = argv[2] if len(argv) > 2 else "."
    result = review(root, load(os.path.join(work, "gitleaks.json")), load(os.path.join(work, "osv.json")),
                    load(os.path.join(work, "semgrep.json")))
    with open(os.path.join(work, "findings.json"), "w", encoding="utf-8") as f:
        json.dump(result, f)
    print(json.dumps({"findings": len(result["findings"]), "counts": result["counts"], "scanners": result["scanners"]}))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
