// Runs the CLI on examples/next-shadcn and checks what it finds. No dependencies: node test/smoke.mjs
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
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
assert.deepEqual(pages.pages.map((p) => p.route).sort(), ['/', '/contact', '/pricing']);

run('audit', '--site', 'example');
const audit = report('audit.json');
assert.equal(audit.summary.interactive, 10);
assert.equal(audit.summary.untracked, 3);
// The contact form is measured by its Form, the demo button by its Dialog; the newsletter form only sends its start.
assert.deepEqual(audit.findings.untracked.map((u) => `${u.file}:${u.line}`).sort(), ['app/contact/page.tsx:28', 'app/layout.tsx:13', 'app/page.tsx:9']);
assert.deepEqual(audit.findings.offTheme.map((f) => f.value).sort(), ['bg-[#ff6600]', 'rounded-[10px]', 'text-gray-500']);
const home = pages.pages.find((p) => p.route === '/');
assert.ok(home.events.some((e) => e.event === 'cta_clicked' && e.props.cta === 'start_trial' && e.via === 'socle/Button'));
const contact = pages.pages.find((p) => p.route === '/contact');
assert.deepEqual(contact.events.map((e) => `${e.event}:${e.props.form ?? e.props.dialog}`), ['form_started:contact', 'form_submitted:contact', 'form_failed:contact', 'dialog_opened:book_demo', 'form_started:newsletter']);

run('conversions', '--site', 'example');
const conv = report('conversions.json');
const revenue = conv.events.find((e) => e.event === 'subscription_started');
assert.equal(revenue.status, 'sent');
assert.equal(revenue.sent[0].side, 'server');
assert.deepEqual(conv.steps.map((s) => s.status), ['measured', 'measured', 'gap', 'gap', 'measured', 'gap']);

// check: the same gaps as the audit, file by file, with a rule id; exit 2 when there are findings.
const check = (...args) => spawnSync('node', [cli, 'check', ...args], { cwd: work, encoding: 'utf8' });
const all = check('--json');
assert.equal(all.status, 2);
const found = JSON.parse(all.stdout).findings.map((f) => `${f.rule} ${f.file.replace(/^.*\/src\//, '')}:${f.line}`).sort();
// components/ui is the library: its <button> is measured where it is used. The anchor of /pricing is waived in the code.
// off-theme-value is opt-in, so the theme findings of the audit are not here.
assert.deepEqual(found, [
  'untracked-element app/contact/page.tsx:28',
  'untracked-element app/layout.tsx:13',
  'untracked-element app/page.tsx:9',
]);
assert.equal(audit.summary.ignored, 1);
assert.equal(check(join(example, 'src/app/api/checkout/route.ts')).status, 0, 'a clean file exits 0');
assert.equal(check(join(work, 'nowhere.tsx')).status, 1, 'nothing checked exits 1');
const gh = check('--github', join(example, 'src/app/page.tsx')).stdout.trim().split('\n');
assert.match(gh[0], /^::warning file=.*page\.tsx,line=9,title=socle\/untracked-element::<Button> sends no event/);
const sarif = JSON.parse(check('--sarif').stdout);
assert.equal(sarif.version, '2.1.0');
assert.equal(sarif.runs[0].results.length, 3);

// A plan turns events it does not list into findings; an ignore that waives nothing is reported on request.
const copy = join(work, 'copy');
cpSync(example, copy, { recursive: true });
writeFileSync(join(copy, 'src/app/page.tsx'), readFileSync(join(copy, 'src/app/page.tsx'), 'utf8').replace('<main>', '<main>\n      {/* socle-ignore off-theme-value: stale */}'));
mkdirSync(join(work, 'p/socle'), { recursive: true });
writeFileSync(join(work, 'p/socle/copy.json'), JSON.stringify({ ...config, site: 'copy', root: '../../copy', plan: ['cta_clicked', 'cta_viewed', 'subscription_started'], check: { on: ['off-theme-value'] } }));
const planned = spawnSync('node', [cli, 'check', '--json', '--report-unused-ignores'], { cwd: join(work, 'p'), encoding: 'utf8' });
const pf = JSON.parse(planned.stdout).findings;
assert.deepEqual([...new Set(pf.filter((f) => f.rule === 'off-plan-event').map((f) => f.message.split('"')[1]))].sort(), ['checkout_started', 'dialog_opened', 'form_failed', 'form_started', 'form_submitted', 'nav_link_clicked']);
assert.deepEqual(pf.filter((f) => f.rule === 'unused-ignore').map((f) => f.line), [6]);
assert.deepEqual(pf.filter((f) => f.rule === 'off-theme-value').map((f) => f.message.split(' ')[0]).sort(), ['bg-[#ff6600]', 'rounded-[10px]', 'text-gray-500']);

// hook: findings go back to the agent once (exit 2 on stderr), then not again until they change; other files stay silent.
const hookRun = (file, cwd = work) => spawnSync('node', [cli, 'hook'], { cwd, encoding: 'utf8', input: JSON.stringify({ cwd, tool_name: 'Edit', tool_input: { file_path: file } }) });
const first = hookRun(join(example, 'src/app/page.tsx'));
assert.equal(first.status, 2);
assert.match(first.stderr, /1 measurement finding .*\n.*line 9  untracked-element/);
assert.equal(hookRun(join(example, 'src/app/page.tsx')).status, 0, 'the same findings are not repeated');
assert.equal(hookRun(join(example, 'src/app/api/checkout/route.ts')).status, 0);
assert.equal(hookRun(join(example, 'README.md')).status, 0);
assert.equal(hookRun(join(example, 'src/app/page.tsx'), mkdtempSync(join(tmpdir(), 'socle-none-'))).status, 0, 'silent without a socle config');

// hook install: one entry, even when run twice, next to the project's other hooks.
const proj = mkdtempSync(join(tmpdir(), 'socle-proj-'));
mkdirSync(join(proj, '.claude'));
writeFileSync(join(proj, '.claude/settings.local.json'), JSON.stringify({ hooks: { PostToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo other' }] }] } }));
for (let i = 0; i < 2; i++) execFileSync('node', [cli, 'hook', 'install'], { cwd: proj, encoding: 'utf8' });
const hooks = JSON.parse(readFileSync(join(proj, '.claude/settings.local.json'), 'utf8')).hooks.PostToolUse;
assert.equal(hooks.length, 2);
assert.equal(hooks[1].matcher, 'Write|Edit|MultiEdit');
assert.match(hooks[1].hooks[0].command, /socle\.mjs" hook$/);

console.log('smoke test passed');
