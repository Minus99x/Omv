"""Offline guard regressions. Run: python3 .github/tests/test_worker_controls.py.

Only Python's standard library and Git are required. The workflow's actual
validation shell is executed against disposable repositories; npm is a stub.
"""
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

WORKFLOW = Path(__file__).resolve().parents[1] / 'workflows/omegavault-hourly-engineering.yml'
if not WORKFLOW.exists():
    WORKFLOW = Path(__file__).with_name('worker.yml')


def step_script(name):
    lines = WORKFLOW.read_text().splitlines()
    start = next(i for i, line in enumerate(lines) if line.strip() == '- name: ' + name)
    start = next(i for i in range(start, len(lines)) if lines[i].strip() == 'run: |') + 1
    end = start
    while end < len(lines) and (not lines[end] or lines[end].startswith('          ')):
        end += 1
    return '\n'.join(line[10:] for line in lines[start:end]) + '\n'


class GuardTests(unittest.TestCase):
    def check_patch(self, edits, allowed):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            def git(*args):
                return subprocess.check_output(['git', *args], cwd=root, stderr=subprocess.DEVNULL)
            git('init', '-q')
            git('config', 'user.email', 'test@example.invalid')
            git('config', 'user.name', 'Offline test')
            for name in ['src/chains/base.js', 'test/base.test.js', 'docs/D1.md']:
                path = root / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text('original\n')
            git('add', '.')
            git('commit', '-qm', 'fixture')
            for name, value in edits.items():
                path = root / name
                path.parent.mkdir(parents=True, exist_ok=True)
                if isinstance(value, tuple):
                    path.symlink_to(value[0])
                elif value is None:
                    path.unlink()
                else:
                    path.write_text(value)
            git('add', '-A')
            patch = git('diff', '--cached', '--binary')
            git('reset', '--hard', 'HEAD')
            (root / 'candidate.patch').write_bytes(patch)
            bin_dir = root / 'bin'
            bin_dir.mkdir()
            stub = bin_dir / 'npm'
            stub.write_text('#!/bin/sh\nprintf "%s\\n" "$*" >> npm-calls\n')
            stub.chmod(0o755)
            result = subprocess.run(['bash', '-c', step_script('Validate paths, apply patch, run tests')],
                cwd=root, env={**os.environ, 'PATH': str(bin_dir) + ':' + os.environ['PATH']},
                text=True, capture_output=True)
            self.assertEqual(result.returncode == 0, allowed, result.stdout + result.stderr)
            calls = root / 'npm-calls'
            if allowed:
                self.assertEqual(calls.read_text().splitlines(), ['ci --ignore-scripts --no-audit --no-fund', 'test', 'run check'])
            else:
                self.assertFalse(calls.exists(), 'Candidate code executed before rejection')

    def test_valid_source(self):
        self.check_patch({'src/chains/base.js': 'corrected\n'}, True)

    def test_valid_test_with_newline_in_name(self):
        self.check_patch({'test/space and\nnewline.js': 'regression\n'}, True)

    def test_docs_only_rejected(self):
        self.check_patch({'docs/D1.md': 'overwritten\n'}, False)

    def test_docs_hidden_in_source_patch_rejected(self):
        self.check_patch({'docs/D1.md': None, 'src/chains/base.js': 'fix\n'}, False)

    def test_workflow_rejected(self):
        self.check_patch({'.github/workflows/evil.yml': 'changed\n'}, False)

    def test_symlink_rejected(self):
        self.check_patch({'test/policy': ('../docs/D1.md',)}, False)

    def test_rename_outside_allowed_paths_rejected(self):
        self.check_patch({'src/chains/base.js': None, 'package.json': 'original\n'}, False)

    def test_empty_patch_rejected(self):
        self.check_patch({}, False)

    def test_stale_patch_three_way_reconciles_and_rejects_conflicts(self):
        """Preserve disjoint upstream commits; never test a conflicted patch."""
        base = 'alpha\nbeta\ngamma\ndelta\nepsilon\nzeta\neta\n'
        for upstream, should_pass in [
            (base.replace('epsilon', 'EPSILON'), True),
            (base.replace('beta', 'CONFLICT'), False),
        ]:
            with self.subTest(should_pass=should_pass):
                with tempfile.TemporaryDirectory() as temp:
                    root = Path(temp)
                    def git(*args):
                        return subprocess.check_output(['git', *args], cwd=root, stderr=subprocess.DEVNULL)
                    git('init', '-q')
                    git('config', 'user.email', 'test@example.invalid')
                    git('config', 'user.name', 'Offline test')
                    file = root / 'src/chains/base.js'
                    file.parent.mkdir(parents=True)
                    file.write_text(base)
                    git('add', '.')
                    git('commit', '-qm', 'base')
                    file.write_text(base.replace('beta', 'BETA'))
                    patch = git('diff', '--binary')
                    git('reset', '--hard', 'HEAD')
                    file.write_text(upstream)
                    git('add', '.')
                    git('commit', '-qm', 'upstream changed')
                    (root / 'candidate.patch').write_bytes(patch)
                    bin_dir = root / 'bin'
                    bin_dir.mkdir()
                    stub = bin_dir / 'npm'
                    stub.write_text('#!/bin/sh\nprintf "%s\\n" "$*" >> npm-calls\n')
                    stub.chmod(0o755)
                    result = subprocess.run(
                        ['bash', '-c', step_script('Validate paths, apply patch, run tests')],
                        cwd=root,
                        env={**os.environ, 'PATH': str(bin_dir) + ':' + os.environ['PATH']},
                        text=True, capture_output=True
                    )
                    self.assertEqual(result.returncode == 0, should_pass, result.stdout + result.stderr)
                    self.assertEqual((root / 'npm-calls').exists(), should_pass)
                    if should_pass:
                        self.assertEqual(file.read_text(), upstream.replace('beta', 'BETA'))

    def test_commit_records_run_origin(self):
        script = step_script('Commit verified engineering change without changing main')
        for field in ['Origin-Run:', 'Origin-Actor-ID:', 'Origin-Event:', 'Origin-Control-SHA:',
                      'Origin-Chat: not-applicable-github-actions']:
            self.assertIn(field, script)
        subprocess.run(['bash', '-n'], input=script, text=True, check=True)


    def test_write_token_job_never_executes_generated_code(self):
        workflow = WORKFLOW.read_text()
        self.assertIn('\n  validate:\n', workflow)
        self.assertIn('\n  commit:\n', workflow)
        validate = workflow.split('\n  validate:\n', 1)[1].split('\n  commit:\n', 1)[0]
        commit = workflow.split('\n  commit:\n', 1)[1]
        self.assertIn('permissions:\n      contents: read', validate)
        self.assertIn('permissions:\n      contents: write', commit)
        self.assertNotIn('contents: write', validate)
        self.assertNotIn('npm test', commit)
        self.assertNotIn('npm ci', commit)
        self.assertNotIn('setup-node@', commit)
        self.assertIn('sha256sum -c -', commit)
        self.assertIn('git apply --check --index verified.patch', commit)
        self.assertIn('Disallowed candidate file mode', commit)
        self.assertIn('base_sha=$(git rev-parse HEAD)', validate)
        self.assertIn('git diff --cached --binary -- src/chains test', validate)
        self.assertIn("test \"$(git rev-parse HEAD)\" = \"$EXPECTED_BASE\"", commit)

    def test_verified_aiken_binary_is_available_for_candidate_code_tests(self):
        workflow = WORKFLOW.read_text()
        engineer = workflow.split('\n  engineer:\n', 1)[1].split('\n  validate:\n', 1)[0]
        validate = workflow.split('\n  validate:\n', 1)[1].split('\n  commit:\n', 1)[0]
        writer = workflow.split('\n  commit:\n', 1)[1]
        for label, job in [('engineer', engineer), ('validate', validate)]:
            self.assertIn('bash scripts/install-aiken-verified.sh', job, label)
            self.assertIn('echo "$RUNNER_TEMP/omegavault-aiken-bin" >> "$GITHUB_PATH"', job, label)
            self.assertIn('npm ci --ignore-scripts --no-audit --no-fund', job, label)
            self.assertIn('permissions:\n      contents: read', job, label)
        self.assertLess(engineer.index('Install checksum-verified Aiken compiler'),
                        engineer.index('Implement substantive offline engineering'))
        self.assertLess(validate.index('Install checksum-verified Aiken compiler'),
                        validate.index('Validate paths, apply patch, run tests'))
        self.assertNotIn('scripts/install-aiken-verified.sh', writer)
        self.assertNotIn('npm ci', writer)
        self.assertEqual(workflow.count('bash scripts/install-aiken-verified.sh'), 2)

    def test_worker_runtime_is_post_october_security_release(self):
        workflow = WORKFLOW.read_text()
        self.assertNotIn("node-version: '22.12.0'", workflow)
        self.assertEqual(workflow.count("node-version: '22.23.4'"), 2)
        self.assertIn('workflow_call:', workflow)



if __name__ == '__main__':
    unittest.main(verbosity=2)
