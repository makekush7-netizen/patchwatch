import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Finding } from "../types/findings.js";
export interface ReviewReport {
  target: string;
  generatedAt: string;
  findings: Finding[];
  tests: "not_run" | "passed" | "failed";
  sonar: "pending" | "failed" | "passed";
}
function escapeHtml(value: unknown): string {
  return String(value).replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char] ?? char);
}
export async function writeReviewReport(directory: string, report: ReviewReport) {
  await mkdir(directory, { recursive: true });
  const rows = report.findings.map(f => `<tr><td>${escapeHtml(f.type)}</td>
    <td>${escapeHtml(f.severity)}</td><td>${escapeHtml(f.title)}</td>
    <td>${escapeHtml(f.file)}:${escapeHtml(f.line)}</td>
    <td>${escapeHtml(f.evidence)}<br>${escapeHtml(f.recommendation)}</td></tr>`).join("\n");
  const html = `<!doctype html><html lang="en"><meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Night Shift local review</title>
  <style>body{font:16px system-ui;max-width:1100px;margin:2rem auto;padding:0 1rem;color:#172033}
  table{border-collapse:collapse;width:100%}td,th{border:1px solid #ccd3df;padding:.7rem;text-align:left;vertical-align:top}
  th{background:#eef2fa}small{color:#475569}</style>
  <h1>Night Shift local review</h1><p>${escapeHtml(report.target)} · ${escapeHtml(report.generatedAt)}</p>
  <p>Findings: ${report.findings.length} · Tests: ${escapeHtml(report.tests)} · SonarQube: ${escapeHtml(report.sonar)}</p>
  <p>Pull requests are disabled in this local review.</p>
  <table><thead><tr><th>Type</th><th>Severity</th><th>Finding</th><th>Location</th><th>Evidence</th></tr></thead>
  <tbody>${rows}</tbody></table></html>`;
  await writeFile(path.join(directory, "report.json"), JSON.stringify(report, null, 2) + "\n");
  await writeFile(path.join(directory, "report.html"), html);
}
