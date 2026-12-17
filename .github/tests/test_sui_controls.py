"""Exercise the actual Sui worker path guards with disposable staged changes."""
import pathlib, subprocess, tempfile, unittest

WORKFLOW = pathlib.Path(__file__).resolve().parents[1] / 'workflows/omegavault-hourly-engineering.yml'
class Controls(unittest.TestCase):
    def test_both_guards(self):
        content = WORKFLOW.read_text()
        guards = [part.split('\n          PYGUARD')[0] for part in content.split("python3 - <<'PYGUARD'\n")[1:]]
        self.assertEqual(len(guards), 2)
        base = 'integrations/sui/'
        for guard in guards:
            for paths, ok in [
                (['vault.mjs','vault.test.mjs'], True),
                (['vault.mjs'], False),
                (['vault.mjs','other.test.mjs'], False),
                (['vault.mjs','vault.test.mjs','../../.github/workflows/extra.yml'], False),
                (['existing.mjs','existing.test.mjs'], False),
                (['vault.mjs','vault.test.mjs','../other.mjs'], False),
                (['bad.mjs','bad.test.mjs'],False),
            ]:
                with self.subTest(paths=paths), tempfile.TemporaryDirectory() as tmp:
                    root = pathlib.Path(tmp)
                    def git(*args):
                        subprocess.run(['git',*args], cwd=root, check=True, capture_output=True)
                    git('init','-q')
                    (root/base).mkdir(parents=True)
                    (root/base/'existing.mjs').write_text('original')
                    git('add','.')
                    git('-c','user.name=Fixture','-c','user.email=test@example.invalid','commit','-qm','base')
                    for name in paths:
                        p=root/base/name
                        p.parent.mkdir(parents=True,exist_ok=True)
                        if name=='bad.mjs':
                            p.symlink_to('existing.mjs')
                        else:
                            p.write_text('new')
                    git('add','.')
                    import textwrap
                    result=subprocess.run(['python3','-c',textwrap.dedent(guard)], cwd=root,capture_output=True)
                    self.assertEqual(result.returncode==0,ok,result.stderr)

if __name__ == '__main__':
    unittest.main()
