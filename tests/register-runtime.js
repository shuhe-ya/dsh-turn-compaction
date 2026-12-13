import { createRequire, registerHooks } from 'node:module';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';

// Test-process-only resolution of already installed host packages. No installs,
// global NODE_PATH changes, profile writes, credentials or real model requests.
const anchor = process.env.DSH_INSTALL_DIR;
if (anchor) {
  if (!isAbsolute(anchor)) throw new Error('DSH_INSTALL_DIR must name an absolute installed DSH package directory');
  const hostRequire = createRequire(join(anchor, 'package.json'));
  registerHooks({
    resolve(specifier, context, nextResolve) {
      try {
        return nextResolve(specifier, context);
      } catch (error) {
        if (error.code !== 'ERR_MODULE_NOT_FOUND' ||
          !(specifier.startsWith('@deepseek-ai/') || specifier === 'zod')) throw error;
        return { url: pathToFileURL(hostRequire.resolve(specifier)).href, shortCircuit: true };
      }
    },
  });
}
