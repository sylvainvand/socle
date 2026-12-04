// Runs the CLI on examples/next-shadcn and checks what it finds. No dependencies: node test/smoke.mjs
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';

const cli = resolve('bin/socle.mjs');
const example = resolve('examples/next-shadcn');
const work = mkdtempSync(join(tmpdir(), 'socle-'));
const run = (...args) => execFileSync('node', [cli, ...args], { cwd: work, encoding: 'utf8' });
const report = (name) => JSON.parse(readFileSync(join(work, 'socle/reports/example', name), 'utf8'));

run('init', example, '--site', 'example');
const config = JSON.parse(readFileSync(join(work, 'socle/example.json'), 'utf8'));
assert.equal(config.framework, 'next-app');
assert.deepEqual(config.tracking.tools, ['posthog']);
assert.deepEqual(config.tracking.calls, [], 'the installed runtime is not the site’s own measure');

run('scan', '--site', 'example');
const pages = report('pages.json');
assert.deepEqual(pages.pages.map((p) => p.route).sort(), ['/', '/pricing']);

run('audit', '--site', 'example');
const audit = report('audit.json');
assert.equal(audit.summary.interactive, 6);
assert.equal(audit.summary.untracked, 2);
assert.deepEqual(audit.findings.untracked.map((u) => `${u.file}:${u.line}`).sort(), ['app/layout.tsx:13', 'app/page.tsx:9']);
assert.deepEqual(audit.findings.offTheme.map((f) => f.value).sort(), ['bg-[#ff6600]', 'rounded-[10px]', 'text-gray-500']);
const home = pages.pages.find((p) => p.route === '/');
assert.ok(home.events.some((e) => e.event === 'cta_clicked' && e.props.cta === 'start_trial' && e.via === 'socle/Button'));

run('conversions', '--site', 'example');
const conv = report('conversions.json');
const revenue = conv.events.find((e) => e.event === 'subscription_started');
assert.equal(revenue.status, 'sent');
assert.equal(revenue.sent[0].side, 'server');
assert.deepEqual(conv.steps.map((s) => s.status), ['measured', 'measured', 'gap', 'gap', 'measured', 'gap']);

console.log('smoke test passed');
