import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

import type { Attempt } from './metrics.ts'
import { measure } from './metrics.ts'

export type { Attempt } from './metrics.ts'

type Result = ReturnType<typeof measure>

/** Do not silently discard unknown usage or turn it into zero. */
function spread(values: (number | null)[]) {
  const sorted = values.filter((value) => value !== null).sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)

  if (!sorted.length || sorted.length !== values.length) return null

  const lower = sorted[Math.floor((sorted.length - 1) / 2)]
  const upper = sorted[middle]

  if (lower === undefined || upper === undefined) return null

  const median = (lower + upper) / 2

  return { min: sorted[0] ?? median, median, max: sorted.at(-1) ?? median }
}

/** The first shuffled round assigns anonymous labels that stay stable across repeats. */
function compare(results: Result[]) {
  const scenarios = [...new Set(results.map((result) => result.scenario))]

  return scenarios.map((scenario, index) => {
    const attempts = results.filter((result) => result.scenario === scenario)
    const scored = attempts.filter((result) => result.status !== 'infrastructure')
    const checks = scored.flatMap((result) => result.acceptance.checks)
    const successes = scored.filter((result) => result.success).length
    const tokens = spread(scored.map((result) => (result.partialUsage ? null : (result.tokens?.total ?? null))))

    return {
      scenario,
      label: String.fromCharCode(65 + index),
      scored: scored.length,
      successes,
      checksPassed: checks.filter((check) => check.passed).length,
      checksRun: checks.length,
      infrastructure: attempts.length - scored.length,
      successRate: scored.length ? successes / scored.length : null,
      tokens,
      tokensPerSuccess:
        tokens && successes ? scored.reduce((sum, result) => sum + (result.tokens?.total ?? 0), 0) / successes : null,
      durationMs: spread(scored.map((result) => result.durationMs)),
    }
  })
}

/** Keep only closed enums, runner IDs and numeric fields in spreadsheet cells. */
function csv(results: Result[]) {
  const rows = results.map((row) => ({
    id: row.id,
    scenario: row.scenario,
    repeat: row.repeat,
    status: row.status,
    success: row.success,
    durationMs: row.durationMs,
    inputTokens: row.tokens?.input,
    cachedTokens: row.tokens?.cached,
    outputTokens: row.tokens?.output,
    reasoningTokens: row.tokens?.reasoning,
    totalTokens: row.tokens?.total,
    partialUsage: row.partialUsage,
    toolCalls: row.toolCalls,
    failedCommands: row.failedCommands,
    skillsRead: row.skillsRead.length,
    mcpCalls: row.mcpCalls.length,
    lines: row.lines,
    dependencies: row.dependencies,
    checksPassed: row.acceptance.checks.filter((check) => check.passed).length,
    checks: row.acceptance.checks.length,
    consoleErrors: row.acceptance.consoleErrors.length,
    stackMatches: row.stackMatches,
    build: row.verification?.build,
    typecheck: row.verification?.typecheck,
    test: row.verification?.test,
  }))

  return [Object.keys(rows[0] ?? {}).join(','), ...rows.map((row) => Object.values(row).join(',')), ''].join('\n')
}

/** Rebuild the reports from the original evidence without paying for another generation. */
export async function writeReport(runDir: string, attempts: Attempt[]) {
  const results = attempts.map((attempt) => measure(runDir, attempt))
  const groups = compare(results)

  writeFileSync(join(runDir, 'summary.json'), JSON.stringify({ groups, attempts: results }, null, 2))
  writeFileSync(join(runDir, 'summary.csv'), csv(results))
  writeFileSync(join(runDir, 'report.html'), html(results, groups))
}

type Groups = ReturnType<typeof compare>

const names = { codex: 'Codex', seemsfine: 'Codex + SeemsFine', smidge: 'Codex + SeemsFine + Smidge' }
const encode = Bun.escapeHTML

/** Keep missing measurements distinct from genuine zeros. */
function number(value: number | null | undefined) {
  return value?.toLocaleString('en-GB', { maximumFractionDigits: 1 }) ?? '—'
}

/** Round duration once so a minute never appears as 60 seconds. */
function duration(ms: number) {
  const seconds = Math.round(ms / 1000)

  return `${Math.floor(seconds / 60)}m ${seconds % 60}s`
}

/** Show the full range next to each median when attempts differ. */
function range(values: ReturnType<typeof spread>, display: (value: number) => string) {
  if (!values) return '—'

  const { median, min, max } = values

  return display(median) + (min !== max ? `<small>${display(min)} – ${display(max)}</small>` : '')
}

/** Hide scenario names even in the accessible tree until the reviewer opts in. */
function heading(group: Groups[number]) {
  return `<b>${group.label}</b><span class="identified"> ${names[group.scenario]}</span>`
}

/** Only reference relative captures from the evaluator, never arbitrary URLs or HTML provided by an app. */
function preview(result: Result) {
  const media = []

  for (const [key, file] of Object.entries(result.acceptance.screenshots)) {
    if (!/^screenshots\/[\w-]+\.png$/.test(file)) continue

    const url = `${result.id}/${file}`

    media.push(`<a data-view="${encode(key)}" href="${url}" target="_blank" rel="noopener" hidden>
      <img loading="lazy" src="${url}" alt="${encode(key.replace('/', ' '))}"></a>`)
  }

  for (const file of result.acceptance.videos) {
    if (!/^videos\/[\w-]+\.webm$/.test(file)) continue

    media.push(`<video data-view="recordings" preload="none" hidden controls src="${result.id}/${file}"></video>`)
  }

  return media.join('')
}

/** Keep diagnostic text and source links hidden during blind assessment. */
function evidence(result: Result) {
  const { verification, acceptance, tokens, id } = result
  const checks = acceptance.checks.map(
    (check) =>
      `<li><strong class="${check.passed ? 'pass' : 'fail'}">${check.passed ? 'Pass' : 'Fail'}</strong>
     ${encode(check.name)}${check.detail ? `<pre>${encode(check.detail)}</pre>` : ''}</li>`,
  )
  const status = result.success ? 'Passed' : result.status === 'completed' ? 'Failed' : result.status
  const links = result.artifacts.map((file) => `<a href="${id}/${file}">${file}</a>`).join(' · ')

  return `<details><summary>Round ${result.repeat} · <strong class="${result.success ? 'pass' : 'fail'}">${status}</strong>
    · ${duration(result.durationMs)} · ${number(tokens?.total)} tokens${result.partialUsage ? ' (partial)' : ''}</summary>
    <p>${links}</p>
    ${result.error ? `<pre>${encode(result.error)}</pre>` : ''}
    <p>${number(tokens?.input)} input (${number(tokens?.cached)} cached) · ${number(tokens?.output)} output
    (${number(tokens?.reasoning)} reasoning)</p>
    <p>Declared dependencies ${result.stackMatches ? 'match' : 'do not match'} the scenario.</p>
    <p>${number(result.lines)} source lines · ${number(result.dependencies)} direct dependencies</p>
    <p>${result.toolCalls} tool calls · ${result.failedCommands} failed commands</p>
    <p>Skills observed · ${encode(result.skillsRead.join(', ') || 'None')}<br>
    MCP calls · ${encode(result.mcpCalls.join(', ') || 'None')}</p>
    <p>${
      verification
        ? Object.entries(verification)
            .map(([task, ok]) => encode(task) + (ok ? ' passed' : ' failed'))
            .join(' · ')
        : 'Build checks unavailable'
    }</p>
    <h4>${acceptance.checks.filter((check) => check.passed).length} / ${checks.length} checks passed${acceptance.complete ? '' : ' · incomplete'}</h4>
    <ul>${checks.join('')}</ul>
    <p>${acceptance.consoleErrors.length} browser errors</p>
    ${acceptance.consoleErrors.map((error) => `<pre>${encode(error)}</pre>`).join('')}
    <details><summary>Tool timeline</summary><ol>${result.timeline.map((label) => `<li>${encode(label)}</li>`).join('')}</ol></details>
    </details>`
}

/** Use the developer guide’s Blueprint colors and native controls so the saved report works offline. */
function html(results: Result[], groups: Groups) {
  const rounds = [...new Set(results.map((result) => result.repeat))]
  const states = ['dashboard', 'garage', 'detail', 'add-vehicle', 'validation', 'empty']
  const rows = groups.map(
    (group) => `<tr><th scope="row">${heading(group)}</th>
    <td>${group.successes} / ${group.scored}<small>${group.successRate === null ? '—' : `${number(100 * group.successRate)}%`}</small></td>
    <td class="identified">${group.checksPassed} / ${group.checksRun}</td><td>${range(group.tokens, number)}</td>
    <td>${number(group.tokensPerSuccess)}</td><td>${range(group.durationMs, duration)}</td>
    <td>${group.infrastructure}</td></tr>`,
  )

  return `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Spanner · Benchmark report</title>
<style>
*{box-sizing:border-box}body{margin:0 auto;padding:0 4vw 60px;max-width:1560px;color:#0a0c10;font:15px/1.5 "Helvetica Neue",Arial,sans-serif}
header,.controls,section{display:flex;gap:16px;flex-wrap:wrap;align-items:center}
header{justify-content:space-between;padding:22px 0;border-bottom:1px solid #dce1eb;font-weight:600}
header span,b,a,summary{color:#0123fe}label,summary,select{cursor:pointer}label{display:inline-flex;gap:8px;align-items:center}
select{font:inherit;border-radius:7px;background:white;border:1px solid #758096;padding:7px 10px;text-transform:capitalize}
h1,h2,h3{letter-spacing:-.035em;margin:0}h1{font-size:clamp(26px,3vw,44px)}h2{font-size:24px;margin-top:34px}
section{margin:26px 0 16px;justify-content:space-between}p{margin:8px 0 16px;color:#4b5361}
.grid{display:grid;grid-template-columns:repeat(${groups.length || 1},minmax(0,1fr));gap:20px}
article{overflow-wrap:anywhere}h3{margin:8px 0;font-size:18px}
b{display:inline-grid;width:30px;height:30px;place-content:center;border:1px solid #c2cafa;background:#f0f3ff;border-radius:7px}
img,video{display:block;width:100%;border:1px solid #dce1eb;border-radius:7px;margin-bottom:12px}
[hidden],body:has(#reveal:checked) .hint,body:not(:has(#reveal:checked)) .identified{display:none}
figure{margin:0}figure:has([data-view]:not([hidden])) p{display:none}figure p{padding:42px 0;text-align:center;background:#f6f8fc}
.scroll{overflow:auto}table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}
th,td{text-align:right;padding:12px 8px;border-bottom:1px solid #dce1eb;white-space:nowrap}
th:first-child{text-align:left;padding-left:0}thead th,small{font-size:13px;color:#4b5361}small{display:block}
details{border-top:1px solid #dce1eb;padding:12px 0}summary{font-weight:600}
pre{white-space:pre-wrap;font-size:13px;background:#f6f8fc;padding:10px}
.pass{color:#126741}.fail{color:#a1202d}ul,ol{padding-left:20px}li{margin:5px 0}
@media(max-width:820px){.grid{grid-template-columns:1fr}.controls{gap:8px}header{gap:8px}select{padding:6px}}
</style>
<header><span>Spanner / Benchmark</span><label><input id="reveal" type="checkbox" autocomplete="off"> Reveal scenarios</label></header>
<main><section><h1>Compare applications</h1>
<div class="controls">
<label>Round <select id="round">${rounds.map((round) => `<option>${round}</option>`).join('')}</select></label>
<label>View <select id="view">
${['desktop', 'mobile'].map((device) => `<optgroup label="${device}">${states.map((state) => `<option value="${device}/${state}">${device} · ${state.replace('-', ' ')}</option>`).join('')}</optgroup>`).join('')}
<option value="recordings">Recordings</option></select></label></div></section>
<div class="grid">${groups
    .map(
      (group) => `<article><h3>${heading(group)}</h3>
<figure>${results
        .filter((result) => result.scenario === group.scenario)
        .map((result) => `<div data-round="${result.repeat}" hidden>${preview(result)}</div>`)
        .join('')}
<p>Capture unavailable</p></figure></article>`,
    )
    .join('')}</div>
<h2>One-shot results</h2>
<p>Medians and ranges exclude infrastructure failures. Tokens per success include failed attempts.
A dash means the measurement is incomplete or undefined.</p>
<div class="scroll"><table><thead><tr><th>Application</th><th>Passed</th><th class="identified">Checks passed</th><th>Median tokens</th><th>Tokens / success</th>
<th>Median time</th><th>Infrastructure failures</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>
<p class="hint">Reveal scenarios to inspect checks, source files and tool activity.</p>
<div class="identified"><h2>Attempt details</h2>
<p>${encode(results[0]?.model ?? '')} · ${encode(results[0]?.effort ?? '')} effort · Codex ${encode(results[0]?.codexVersion ?? '')}
 · <a href="summary.json">Summary JSON</a> · <a href="summary.csv">Summary CSV</a></p>
<div class="grid">${groups
    .map(
      (group) =>
        `<article><h3>${heading(group)}</h3>${results
          .filter((result) => result.scenario === group.scenario)
          .map(evidence)
          .join('')}</article>`,
    )
    .join('')}</div></div></main>
<script>
// Switch all columns together so each comparison uses a matching task and viewport.
function selectView() {
  for (const panel of document.querySelectorAll('[data-round]')) {
    panel.hidden = panel.dataset.round !== document.querySelector('#round').value
    for (const media of panel.querySelectorAll('[data-view]')) {
      media.hidden = panel.hidden || media.dataset.view !== document.querySelector('#view').value
      if (media.hidden && media.tagName === 'VIDEO') media.pause()
    }
  }
}
document.querySelector('.controls').addEventListener('change',selectView)
selectView()
</script></html>`
}
