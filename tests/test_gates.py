import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import textwrap
import unittest

ROOT = Path(__file__).resolve().parents[1]
WORKFLOW = ROOT / '.github' / 'workflows' / 'gates.yml'
# The method gate's report step runs on ubuntu-latest under bash; its tests run it where bash can.
BASH = os.name != 'nt' and shutil.which('bash') is not None

# Every command CI runs, in order (AGENTS.md); a dropped or reordered gate fails here, not silently in CI.
RUNS = [
    'git config --global user.name "Gates CI"',
    'git config --global user.email "gates-ci@example.invalid"',
    'npm ci',
    'python tools/validate.py',
    'python tools/selection.py --check',
    'node tools/bundle-kits.mjs --check',
    'node tools/bundle-workbench.mjs --check',
    'node tools/kit.mjs index --check',
    'node tools/kit.mjs package --check',
    "python tools/consistency.py --base ${{ github.event.pull_request.base.sha || github.event.before || 'origin/main' }}",
    'node tools/release.mjs check',
    'npm run lint',
    'node tools/check-language.mjs',
    'node tools/check-kit-layering.mjs',
    'python -m unittest discover -s tests -v',
    'node --test "tests/*.test.mjs"',
    'node --test "plugins/*/tests/*.test.mjs"',
    'node tools/run-native-tests.mjs --plan >> "$GITHUB_OUTPUT"',
    'git config --global user.name "Gates CI"',
    'git config --global user.email "gates-ci@example.invalid"',
    'npm ci',
    'node tools/run-native-tests.mjs --shard ${{ matrix.shard }}',
    'node tools/run-native-tests.mjs --verify native-reports',
]

# Decision public-ci-matrix.
PULL_REQUEST_OS = ['ubuntu-latest']
PUSH_OS = ['ubuntu-latest', 'windows-latest', 'macos-latest']


class GatesWorkflowTests(unittest.TestCase):
    """Reads gates.yml as text: the standard library has no YAML parser, and the checks need only these lines."""

    def setUp(self):
        self.text = WORKFLOW.read_text(encoding='utf-8')

    def test_triggers_cover_pull_requests_main_pushes_and_a_dispatch(self):
        self.assertIn("on:\n  pull_request:\n    branches: [main]\n  push:\n    branches: [main]\n  workflow_dispatch:\n\npermissions:", self.text)

    def test_a_running_main_push_is_never_cancelled(self):
        # A release needs a finished run (decision public-automatic-releases).
        self.assertIn("  cancel-in-progress: ${{ github.event_name == 'pull_request' }}\n", self.text)

    def test_event_selects_the_operating_systems(self):
        match = re.search(r"os: \$\{\{ github\.event_name == 'push' && fromJSON\('(\[.*?\])'\) \|\| fromJSON\('(\[.*?\])'\) \}\}", self.text)
        self.assertIsNotNone(match, 'the matrix os line has changed shape')
        self.assertEqual(json.loads(match.group(1)), PUSH_OS)
        self.assertEqual(json.loads(match.group(2)), PULL_REQUEST_OS)
        # The native shards and their verify job run on the same operating systems as the gates.
        self.assertEqual(self.text.count(match.group(0)), 3)
        self.assertIn('runs-on: ${{ matrix.os }}', self.text)
        self.assertIn('fail-fast: false', self.text)

    def test_every_gate_is_kept(self):
        self.assertEqual(re.findall(r'^ +run: (.*)$', self.text, re.MULTILINE), RUNS)
        self.assertNotIn('working-directory:', self.text)

    def test_no_gate_may_fail_quietly(self):
        self.assertNotIn('continue-on-error', self.text)
        self.assertEqual(re.findall(r'^ +if: (.*)$', self.text, re.MULTILINE), ['always()', 'always()'])
        self.assertIn('if-no-files-found: error', self.text)

    def test_setup_stays_pinned(self):
        uses = re.findall(r'uses: (\S+)', self.text)
        self.assertEqual(len(uses), 11)
        for action in uses:
            self.assertRegex(action, r'^actions/[a-z-]+@[0-9a-f]{40}$')
        self.assertIn('fetch-depth: 0', self.text)
        self.assertIn("python-version: '3.12'", self.text)
        self.assertIn("node-version: '22.22.0'", self.text)

    def test_native_lane_has_exact_installed_cli(self):
        self.assertIn('IA_CORE_TEST_CLI: ${{ github.workspace }}/node_modules/@inventarch/cli/dist/main.js', self.text)
        inventory = json.loads((ROOT / 'tools/native-inventory.json').read_text(encoding='utf-8'))
        self.assertEqual({case['id'] for case in inventory['cases']}, {'native-releases', 'native-adopt-retained-language-base', 'MI-T04', 'MI-T05', 'native-closure-ownership', 'native-closure-plural-workspaces', 'native-closure-capability-roots', 'native-closure-missing-dependencies', 'native-closure-retention-execution', 'native-closure-executor-refusal', 'native-closure-validation-before-publish', 'native-closure-historical-refusal', 'native-closure-cwd-refusal', 'native-carried-ia-kb', 'native-method-position', 'native-exit-evidence-positions', 'native-exit-evidence-stale', 'native-method-advise-placement', 'native-method-advise-hooks', 'native-method-gate-admission'})
        self.assertEqual(len({case['id'] for case in inventory['cases']}), len(inventory['cases']))
        for case in inventory['cases']:
            self.assertEqual(case['mode'], 'native')
            self.assertEqual(set(case['platforms']), {'linux', 'win32', 'darwin'})
            self.assertIn(case['shard'], range(1, inventory['shards'] + 1))
        self.assertEqual({case['shard'] for case in inventory['cases']}, set(range(1, inventory['shards'] + 1)))

    def test_checkout_is_lf(self):
        self.assertIn('* text=auto eol=lf', (ROOT / '.gitattributes').read_text(encoding='utf-8').splitlines())


class PublishPublicKitsWorkflowTests(unittest.TestCase):
    """The publish step for @inventarch/public-kits (decision public-kits-package): dispatch only, from main,
    checked against its sources, refusing a published version, and published with provenance under OIDC, no token."""

    def setUp(self):
        self.text = (ROOT / '.github' / 'workflows' / 'publish-public-kits.yml').read_text(encoding='utf-8')

    def test_only_a_dispatch_starts_it_from_main(self):
        on = self.text[self.text.index('\non:\n'):self.text.index('\npermissions:')]
        inputs = ''.join(rf'      {name}:\n        description: .+\n        required: false\n        type: string\n'
                         for name in ('sha', 'tag'))
        self.assertRegex(on, r'^\non:\n  workflow_dispatch:\n    inputs:\n' + inputs + '$')
        self.assertNotRegex(self.text, r'git (switch|checkout)')
        for trigger in ('push:', 'pull_request', 'schedule:', 'workflow_run'):
            self.assertNotIn(trigger, self.text)
        self.assertIn('test "$GITHUB_REF" = refs/heads/main', self.text)

    def test_runs_in_the_npm_environment(self):
        # npm trusts the workflow only in this environment, which GitHub deploys only from main.
        self.assertIn('    runs-on: ubuntu-latest\n    environment:\n      name: npm\n', self.text)
        self.assertEqual(self.text.count('environment:'), 1)

    def test_publishes_with_oidc_and_no_token(self):
        self.assertIn('permissions:\n  contents: read\n  id-token: write\n', self.text)
        self.assertNotIn('secrets.', self.text)
        self.assertNotIn('NODE_AUTH_TOKEN', self.text)
        self.assertNotIn('NPM_TOKEN', self.text)
        publish, release = self.text.split('\n  release:\n')
        runs = re.findall(r'^ +run: (.*)$', publish, re.MULTILINE)
        self.assertEqual(runs[-1], 'npm publish --provenance --access public')
        # What waited for the package is released from a second job, which has no npm identity.
        self.assertIn('    needs: publish\n', release)
        # The package of an earlier plugin release starts no release.
        self.assertIn('    if: ${{ !inputs.tag }}\n', release)
        self.assertIn('    permissions:\n      actions: write\n', release)
        self.assertIn('gh workflow run release.yml --repo "$GITHUB_REPOSITORY" --ref main', release)
        self.assertNotIn('actions: write', publish)
        self.assertEqual(sum(r.startswith('npm publish') for r in runs), 1)

    def test_checks_refuse_and_build_before_publishing(self):
        runs = re.findall(r'^ +run: (.*)$', self.text, re.MULTILINE)
        order = ['|', '|', 'npm ci --ignore-scripts', 'node tools/bundle-kits.mjs --check', 'node tools/kit.mjs index --check',
                 'node tools/kit.mjs package --check', '|', 'node tools/kit.mjs package --build',
                 'node tools/kit.mjs package --check --built', 'npm pack --dry-run --json',
                 'npm publish --provenance --access public', '|']
        self.assertEqual([r for r in runs if r in order], order)
        self.assertIn('is already published', self.text)

    def test_an_older_release_needs_its_tag_on_main_and_never_becomes_latest(self):
        self.assertIn("ref: ${{ inputs.tag && format('refs/tags/{0}', inputs.tag) || github.sha }}", self.text)
        # Unset without a tag: npm refuses to move `latest` back only while nobody names a tag.
        self.assertIn("NPM_CONFIG_TAG: ${{ inputs.tag && 'previous' || '' }}", self.text)
        # The inputs reach a shell only through the environment.
        self.assertIn('        env:\n          TAG: ${{ inputs.tag }}\n          SHA: ${{ inputs.sha }}\n        run: |\n', self.step(self.TAG_GUARD))
        self.assertIn('        env:\n          SHA: ${{ inputs.sha }}\n        run: |\n', self.step(self.SHA_GUARD))
        for name in (self.TAG_GUARD, self.SHA_GUARD):
            self.assertNotIn('${{', self.step(name).split('run: |\n')[1])

    TAG_GUARD = 'Accept only a plugin release that main contains'
    SHA_GUARD = 'Refuse a package other than the one the release qualified'

    def step(self, name):
        return re.split(r'(?m)^      - ', self.text.split(f'      - name: {name}\n')[1])[0]

    @unittest.skipUnless(BASH, 'the publish job runs on ubuntu-latest under bash')
    def test_the_guards_accept_only_what_main_contains(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder) / 'repo'
            root.mkdir()

            def git(*args):
                return subprocess.run(['git', '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', *args],
                                      cwd=root, check=True, capture_output=True, text=True).stdout.strip()

            def commit(file):
                (root / file).parent.mkdir(parents=True, exist_ok=True)
                (root / file).write_text(file, encoding='utf-8')
                git('add', '.')
                git('commit', '--quiet', '-m', file)
                return git('rev-parse', 'HEAD')

            def accepts(name, tag='', sha=''):
                script = Path(folder) / 'guard.sh'
                script.write_text(textwrap.dedent(self.step(name).split('run: |\n')[1]), encoding='utf-8')
                done = subprocess.run(['bash', '--noprofile', '--norc', '-eo', 'pipefail', str(script)], cwd=root,
                                      env={**os.environ, 'TAG': tag, 'SHA': sha}, capture_output=True, text=True)
                return done.returncode == 0

            git('init', '--quiet')
            before = commit('packages/public-kits/package.json')
            qualified = commit('kits/ia-kb/README.md')
            main = commit('docs/unrelated.md')
            git('update-ref', 'refs/remotes/origin/main', main)
            self.assertTrue(accepts(self.TAG_GUARD, tag='ia-v1.10.2'))
            self.assertTrue(accepts(self.TAG_GUARD))
            self.assertTrue(accepts(self.TAG_GUARD, sha=main))
            self.assertFalse(accepts(self.TAG_GUARD, tag='ia-v1.10.2', sha=main))
            for name in ('main', 'v1.10.2', 'ia-v1.10', 'ia-v1.10.2-rc.1', 'ia-v1.10.2;true', 'x\nia-v1.10.2'):
                self.assertFalse(accepts(self.TAG_GUARD, tag=name), name)
            self.assertTrue(accepts(self.SHA_GUARD))
            self.assertTrue(accepts(self.SHA_GUARD, sha=main))
            self.assertTrue(accepts(self.SHA_GUARD, sha=qualified), 'main changed, but not the package')
            self.assertFalse(accepts(self.SHA_GUARD, sha=before), 'main changed the package since')
            self.assertFalse(accepts(self.SHA_GUARD, sha=main[:12]))
            outside = commit('docs/not-on-main.md')
            self.assertFalse(accepts(self.TAG_GUARD, tag='ia-v1.10.2'))
            self.assertFalse(accepts(self.SHA_GUARD, sha=outside))

    def test_pins_its_tools(self):
        self.assertIn("node-version: '22.22.2'", self.text)
        self.assertNotRegex(self.text, r'(?m)^ +registry-url:')
        self.assertIn('npm@12.2.0', self.text)
        for action in re.findall(r'uses: (\S+)', self.text):
            self.assertRegex(action, r'^actions/[a-z-]+@[0-9a-f]{40}$')
        self.assertNotIn('continue-on-error', self.text)


def pinned_actions(case, text):
    for action in re.findall(r'uses: (\S+)', text):
        case.assertRegex(action, r'^actions/[a-z-]+@[0-9a-f]{40}$')
    case.assertNotIn('continue-on-error', text)


class ReleaseWorkflowTests(unittest.TestCase):
    """Automatic releases (decision public-automatic-releases): only a main push that passed Gates, or an operator,
    starts one; it installs nothing beside its write token, never writes to main and never forces a ref."""

    def setUp(self):
        self.text = (ROOT / '.github' / 'workflows' / 'release.yml').read_text(encoding='utf-8')

    def test_starts_after_gates_on_main_or_by_dispatch(self):
        self.assertIn('on:\n  workflow_run:\n    workflows: [Gates]\n    types: [completed]\n    branches: [main]\n  workflow_dispatch:\n\npermissions:\n  contents: read\n', self.text)
        self.assertTrue(WORKFLOW.read_text(encoding='utf-8').count('\nname: Gates\n') == 1, 'workflow_run names Gates by its name')
        for condition in ("github.ref == 'refs/heads/main'", "workflow_run.event == 'push'", "workflow_run.conclusion == 'success'",
                          'workflow_run.head_repository.full_name == github.repository'):
            self.assertIn(condition, self.text)
        self.assertIn('  group: release\n  cancel-in-progress: false\n', self.text)

    def test_holds_only_the_rights_it_needs(self):
        self.assertIn('    environment: release\n    permissions:\n      contents: write\n      actions: write\n', self.text)
        for absent in ('id-token:', 'npm publish', 'npm ci', 'npm install', '--force', 'refs/heads/main"', 'gh pr '):
            self.assertNotIn(absent, self.text)
        self.assertEqual(set(re.findall(r'secrets\.(\w+)', self.text)), {'RELEASE_DEPLOY_KEY'})
        self.assertEqual(self.text.count('git push'), 1)
        self.assertIn('git push --atomic "git@github.com:$GITHUB_REPOSITORY.git" "${refs[@]}"', self.text)
        self.assertIn('persist-credentials: false', self.text)
        # The key's value reaches one step, which runs no repository code.
        self.assertEqual(self.text.count('${{ secrets.RELEASE_DEPLOY_KEY }}'), 1)
        push = self.text.split('      - name: Push stable and its tags together\n')[1].split('      - name: ')[0]
        self.assertIn('${{ secrets.RELEASE_DEPLOY_KEY }}', push)
        self.assertNotRegex(push, r'\b(node|python|npm) ')
        pinned_actions(self, self.text)

    def test_checks_before_it_publishes(self):
        order = ['Refuse to run without the release key', 'actions/checkout@', 'Finish an earlier release',
                 'node tools/release-target.mjs select', 'node tools/release-target.mjs ready',
                 'node tools/release.mjs stamp --base', 'python tools/selection.py --write', 'python tools/validate.py',
                 'python tools/selection.py --check', 'python tools/consistency.py', 'node tools/release.mjs check',
                 'node tools/release.mjs show', 'git push --atomic']
        self.assertEqual(sorted(order, key=self.text.index), order)
        # Values reach the shell through the environment, never spliced into a script.
        for body in re.findall(r'run: \|\n((?: {10}.*\n|\n)+)', self.text):
            self.assertNotIn('${{', body)

    def test_only_deploy_keys_move_stable(self):
        rules = json.loads((ROOT / '.github' / 'rulesets' / 'stable.json').read_text(encoding='utf-8'))
        self.assertEqual(rules['conditions']['ref_name']['include'], ['refs/heads/stable'])
        self.assertEqual([actor['actor_type'] for actor in rules['bypass_actors']], ['DeployKey'])
        self.assertEqual({rule['type'] for rule in rules['rules']}, {'creation', 'update'})
        # A bypass covers a whole ruleset, so what nobody may do is in one of its own.
        history = json.loads((ROOT / '.github' / 'rulesets' / 'stable-history.json').read_text(encoding='utf-8'))
        self.assertEqual(history['conditions'], rules['conditions'])
        self.assertEqual(history['bypass_actors'], [])
        self.assertEqual({rule['type'] for rule in history['rules']}, {'deletion', 'non_fast_forward'})


def report_step(text):
    """The report step's shell, dedented as the runner writes it to a script; the job runs it with bash -e, no pipefail."""
    lines = text.splitlines()
    name = lines.index('      - name: Method gate report (never blocks)')
    run = next(at for at in range(name, len(lines)) if lines[at].strip() == 'run: |')
    depth = len(lines[run]) - len(lines[run].lstrip())
    body = []
    for line in lines[run + 1:]:
        if line.strip() and len(line) - len(line.lstrip()) <= depth:
            break
        body.append(line)
    return textwrap.dedent('\n'.join(body)) + '\n'


class MethodGateWorkflowTests(unittest.TestCase):
    """The method gate on this repository's own records (decision public-method-gate-ci): a report, never a block, and
    not a required check. It reads the workflow as text and asserts on step text, because the report step is one block,
    and runs that step's shell with node stubbed."""

    def setUp(self):
        self.text = (ROOT / '.github' / 'workflows' / 'method-gate.yml').read_text(encoding='utf-8')

    def test_actions_are_pinned_and_nothing_fails_quietly(self):
        pinned_actions(self, self.text)
        self.assertEqual(self.text.count('uses: '), 2)

    def test_runs_on_pull_requests_and_main_with_a_read_only_token(self):
        self.assertIn('on:\n  pull_request:\n    branches: [main]\n  push:\n    branches: [main]\n  workflow_dispatch:\n\npermissions:\n  contents: read\n', self.text)
        for absent in ('pull_request_target', 'secrets.', 'id-token:', 'contents: write', 'pull-requests: write', 'schedule:', 'workflow_run:'):
            self.assertNotIn(absent, self.text)
        self.assertIn("node-version: '22.22.0'", self.text)

    def test_restores_the_workspace_then_runs_the_gate(self):
        runs = re.findall(r'^ +run: (.*)$', self.text, re.MULTILINE)
        self.assertEqual([r for r in runs if r != '|'], ['npm ci', 'npm run kits:install'])
        order = ['run: npm ci', 'run: npm run kits:install', 'node plugins/ia/scripts/method-gate.mjs --root . $plans']
        self.assertEqual(sorted(order, key=self.text.index), order)
        self.assertIn("IA_NO_HANDOFF: '1'", self.text)

    def test_every_plan_the_records_author_is_passed_by_its_full_identity(self):
        self.assertIn("grep -rh --include='*.ia' '^@plan ' .ia/src", self.text)
        self.assertIn('--plan work-system/definition/plan/', self.text)
        self.assertIn('test -d .ia/src', self.text)
        self.assertIn('--budget 600', self.text)

    def test_the_report_is_shown_and_never_blocks(self):
        for absent in ('--strict', 'exit 1', '|| true', 'continue-on-error'):
            self.assertNotIn(absent, self.text)
        self.assertIn('GITHUB_STEP_SUMMARY', self.text)
        self.assertIn('Method gate (report only: it never blocks)', self.text)

    def test_a_rule_or_task_not_evaluated_raises_a_warning(self):
        self.assertIn(r"grep -Eq 'NOT EVALUATED|UNKNOWN|task\(s\) unknown'", self.text)
        self.assertIn('::warning title=Method gate::', self.text)

    def test_the_warning_pattern_matches_what_the_gate_prints(self):
        pattern = re.compile(r'NOT EVALUATED|UNKNOWN|task\(s\) unknown')
        for printed in ('EXIT-EVIDENCE: NOT EVALUATED: the task could not be read',
                        '2 of 2 rules evaluated: exit-evidence NOT EVALUATED',
                        'ceiling (2 of 2 plan run(s)): 0 beyond the ceiling, 0 first layer (information), 30 clear, 1 UNKNOWN (not evaluated)',
                        '2 of 2 rules evaluated, 1 task(s) unknown'):
            self.assertRegex(printed, pattern)
        self.assertNotRegex('2 of 2 rules evaluated', pattern)

    def run_report(self, records):
        """Runs the report step in a scratch checkout whose .ia/src holds `records` (None: no .ia/src), node stubbed."""
        with tempfile.TemporaryDirectory() as scratch:
            root = Path(scratch)
            if records is not None:
                (root / '.ia' / 'src').mkdir(parents=True)
                for name, body in records.items():
                    (root / '.ia' / 'src' / name).write_text(body, encoding='utf-8')
            stub = root / 'bin' / 'node'
            stub.parent.mkdir()
            stub.write_text('#!/bin/sh\necho "node $*"\n', encoding='utf-8')
            stub.chmod(0o755)
            (root / 'runner').mkdir()
            script = root / 'report.sh'
            script.write_text(report_step(self.text), encoding='utf-8')
            summary = root / 'summary.md'
            env = {**os.environ, 'PATH': f'{stub.parent}{os.pathsep}{os.environ["PATH"]}', 'IA_NO_HANDOFF': '1',
                   'RUNNER_TEMP': str(root / 'runner'), 'GITHUB_STEP_SUMMARY': str(summary)}
            done = subprocess.run(['bash', '-e', str(script)], cwd=root, env=env, capture_output=True, text=True)
            return done.returncode, done.stdout, summary.read_text(encoding='utf-8') if summary.exists() else ''

    @unittest.skipUnless(BASH, 'the report step runs on ubuntu-latest under bash')
    def test_the_report_step_passes_every_plan_and_shows_the_report(self):
        code, out, summary = self.run_report({'work.ia': '@plan alpha\n  meaning\n', 'more.ia': '@plan beta  \n'})
        self.assertEqual(code, 0)
        self.assertIn('node plugins/ia/scripts/method-gate.mjs --root . ', out)
        for plan in ('alpha', 'beta'):
            self.assertIn(f'--plan work-system/definition/plan/{plan} ', out)
        self.assertIn('--budget 600', out)
        self.assertIn('Method gate (report only: it never blocks)', summary)
        self.assertIn('node plugins/ia/scripts/method-gate.mjs', summary)

    @unittest.skipUnless(BASH, 'the report step runs on ubuntu-latest under bash')
    def test_the_report_step_skips_when_no_plan_is_left(self):
        code, out, summary = self.run_report({'workspace.ia': '@workspace marketplace\n', 'decisions.ia': '@decision x\n'})
        self.assertEqual(code, 0)
        self.assertNotIn('method-gate.mjs', out)
        note = "No plan record in .ia/src: this repository's plans are kept with InventArch's other work records"
        self.assertIn(note, out)
        self.assertIn('Method gate (report only: it never blocks)', summary)
        self.assertIn(note, summary)

    @unittest.skipUnless(BASH, 'the report step runs on ubuntu-latest under bash')
    def test_the_report_step_turns_red_without_its_records(self):
        code, out, _ = self.run_report(None)
        self.assertNotEqual(code, 0)
        self.assertNotIn('method-gate.mjs', out)

    def test_it_stays_out_of_the_required_checks(self):
        rules = (ROOT / '.github' / 'rulesets' / 'main.json').read_text(encoding='utf-8')
        self.assertNotIn('Method gate', rules)
        self.assertIn('Gates (ubuntu-latest)', rules)
        self.assertIn('Native verified (ubuntu-latest)', rules)


if __name__ == '__main__':
    unittest.main()
