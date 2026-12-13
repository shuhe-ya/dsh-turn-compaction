import { registerHooks } from 'node:module';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';

// Test-process-only resolution of already installed host packages. No installs,
// global NODE_PATH changes, profile writes, credentials or real model requests.
const anchor = process.env.DSH_INSTALL_DIR;
if (anchor) {
  if (!isAbsolute(anchor)) throw new Error('DSH_INSTALL_DIR must name an absolute installed DSH package directory');
  const hostURL = pathToFileURL(join(anchor, 'package.json')).href;
  const project = new URL('../', import.meta.url).href;
  registerHooks({
    resolve(specifier, context, nextResolve) {
      // Resolve the project's imports from the selected host even if a local
      // node_modules exists. Each host package still resolves its own imports.
      if ((specifier.startsWith('@deepseek-ai/') || specifier === 'zod') &&
          (context.parentURL?.startsWith(`${project}tests/`) || context.parentURL?.startsWith(`${project}src/`))) {
        return nextResolve(specifier, { ...context, parentURL: hostURL });
      }
      return nextResolve(specifier, context);
    },
  });
}
