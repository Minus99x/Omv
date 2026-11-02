import fs from 'node:fs';
import path from 'node:path';

function inside(root, candidate) {
  const relative = path.relative(root, candidate);
  return relative !== '' && relative !== '..' &&
    !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

export function resolveStaticFile(publicDir, pathname) {
  const root = fs.realpathSync(publicDir);
  const requested = decodeURIComponent(pathname === '/' ? '/index.html' : pathname);
  const candidate = path.resolve(root, `.${path.sep}${requested}`);
  if (!inside(root, candidate)) throw new Error('Static path escapes public directory.');
  const real = fs.realpathSync(candidate);
  if (!inside(root, real)) throw new Error('Static symlink escapes public directory.');
  return real;
}
