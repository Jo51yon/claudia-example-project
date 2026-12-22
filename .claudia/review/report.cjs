// Claudia repo review report in the Sicoru house style (sicoru-doc.cjs, copied verbatim from oursafe-space
// docs/_platform/document-style; do not restyle). Deterministic: the content comes only from the review data Claudia
// returned (claudia_repo_review_report_data) and the scanners' findings. No model writes any of it.
//
//   node report.cjs <report-data.json> <out.docx>
// then: soffice --headless --convert-to pdf <out.docx>
const fs = require("fs");
const path = require("path");
const S = require("./sicoru-doc.cjs");
const { P, H1, H2, bullet, table, callout, gap, titleBlock, build } = S;

const SEV = ["critical", "high", "medium", "low", "info"];
const AREA_LABEL = { secrets: "Secrets", dependencies: "Dependencies", "code-security": "Code security", tests: "Tests",
  docs: "Documentation", governance: "Governance gates", licences: "Licences" };
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const band = (n) => (n >= 90 ? "Good" : n >= 70 ? "Fair" : n >= 40 ? "Weak" : "Poor");

function reportChildren(d, now = new Date()) {
  const rv = d.review || {};
  const findings = d.findings || [];
  const closed = d.closed || [];
  const basic = (d.tier || rv.tier) !== "comprehensive";
  const counts = Object.fromEntries(SEV.map((s) => [s, findings.filter((f) => f.severity === s).length]));
  const withTask = findings.filter((f) => f.task_key);
  const date = now.toISOString().slice(0, 10);
  const scores = rv.scores || {};
  const worst = Object.entries(scores).sort((a, b) => a[1] - b[1])[0];

  const out = [
    ...titleBlock({ kicker: "Repository review", title: d.project?.name || d.project?.slug || "Project",
      subtitle: `Baseline review of ${d.project?.repo || "the connected repository"} against the checks Claudia applies`,
      meta: `${date}  ·  ${basic ? "Basic review (Free plan)" : "Comprehensive review"}  ·  commit ${(rv.commit_sha || "?").slice(0, 10)}  ·  Confidential` }),
    P(`**Summary.** The review found **${findings.length} open finding${findings.length === 1 ? "" : "s"}**: ` +
      SEV.filter((s) => counts[s]).map((s) => `${counts[s]} ${s}`).join(", ") + (findings.length ? "." : "none.") +
      ` ${withTask.length} remediation task${withTask.length === 1 ? " is" : "s are"} on the project ledger.` +
      (closed.length ? ` ${closed.length} finding${closed.length === 1 ? " from the last review is" : "s from the last review are"} now closed.` : "") +
      (worst ? ` The weakest area is **${AREA_LABEL[worst[0]] || worst[0]}** (${worst[1]}/100).` : "")),
  ];
  if (counts.critical) out.push(callout("Act first", `${counts.critical} critical finding${counts.critical === 1 ? "" : "s"}. A secret found in the code or its history must be treated as exposed: rotate it before removing it.`));
  out.push(gap());

  out.push(H1("Scores by area"));
  out.push(table(["Area", "Score", "Rating", "Open findings"],
    Object.keys(AREA_LABEL).map((a) => [AREA_LABEL[a], String(scores[a] ?? 100), band(scores[a] ?? 100),
      String(findings.filter((f) => f.area === a).length)]), [40, 15, 20, 25]));
  out.push(gap());
  out.push(P("Each area starts at 100 and loses 40 per critical, 15 per high, 5 per medium and 1 per low finding."));

  out.push(H1("Findings by severity"));
  if (!findings.length) out.push(P("No open findings."));
  for (const s of SEV) {
    const rows = findings.filter((f) => f.severity === s);
    if (!rows.length) continue;
    out.push(H2(`${cap(s)} (${rows.length})`));
    out.push(table(["Finding", "Where", "Gate it fails"], rows.slice(0, 60).map((f) => [
      (f.new ? "**New.** " : "") + f.title, f.path || "-", f.gate || "-"]), [46, 26, 28]));
    if (rows.length > 60) out.push(P(`${rows.length - 60} more ${s} findings are listed on the project ledger.`));
  }

  out.push(H1("Remediation tasks"));
  if (withTask.length) {
    out.push(P(`Each task is on the project ledger: ${d.ledger_url}`));
    out.push(table(["Task", "Severity", "Finding"], withTask.slice(0, 80).map((f) => [f.task_key, cap(f.severity), f.title]), [30, 14, 56]));
    out.push(gap());
  } else out.push(P("No remediation tasks were raised."));
  const untasked = findings.filter((f) => !f.task_key && f.severity !== "info").length;
  if (basic && untasked) out.push(P(`The Free plan raises tasks for the 10 most severe findings. ${untasked} further finding${untasked === 1 ? " has" : "s have"} no task yet.`));

  if (basic) {
    out.push(H1("What the paid plans add"));
    out.push(bullet("A remediation task for **every** finding, not only the top 10."));
    out.push(bullet("An **independent security review**: a reviewer agent gives each finding a verdict (accept, reject, fix with care, needs a person) and its impact."));
    out.push(bullet("A **documentation-quality review** of designs, the source-code map and test scripts."));
    out.push(bullet("A **re-review on every promotion to main**, tracking findings closed and opened."));
    out.push(bullet("**Hosted agents** can work the remediation tasks. Enterprise plans can also request a pen-test lab engagement."));
  }

  out.push(H1("Method and evidence"));
  out.push(P("The review ran in the project's own GitHub Actions. It uses deterministic scanners only; no AI model read the code and no AI tokens were used for it."));
  const sc = rv.counts?.scanners || d.scanners || {};
  out.push(table(["Check", "Tool", "Ran"], [
    ["Secrets over the whole history", "gitleaks (redacted output)", sc.gitleaks || "-"],
    ["Known-vulnerable dependencies", "osv-scanner", sc["osv-scanner"] || "-"],
    ["Code security patterns", "semgrep, open-source rules", sc.semgrep || "-"],
    ["Gates, hooks, source-code map, tests, docs, licences", "Claudia structure check", sc.structure || "-"]], [45, 35, 20]));
  if (rv.run_url) out.push(P(`Run: ${rv.run_url}`));
  out.push(P(`Review ${rv.id || ""}  ·  commit ${rv.commit_sha || "?"}  ·  ref ${rv.ref || "?"}`));
  return out;
}

module.exports = { reportChildren };

if (require.main === module) {
  const [, , dataPath, outPath] = process.argv;
  const d = JSON.parse(fs.readFileSync(dataPath, "utf8"));
  build({ shortTitle: `Repository review, ${d.project?.slug || "project"}`, logoPath: path.join(__dirname, "sicoru-logo.png"),
    children: reportChildren(d), out: outPath }).then(() => console.log("ok", outPath));
}
