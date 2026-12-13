import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { join } from 'node:path';

// Use each installation's parser, including its support for !!js in profile patches.
export function entryParser(include) {
  if (include.parseEntryYaml) return include.parseEntryYaml;
  const hostRequire = createRequire(join(process.env.DSH_INSTALL_DIR, 'package.json'));
  const yaml = hostRequire('js-yaml');
  return text => yaml.load(text, { schema: include.entryListSchema });
}

// Newer DSH releases separate SessionStore from Session data. Mount the native
// provider without a persistence backend so the fixture stays in memory.
export async function mountSessions(root) {
  const sessions = await import('@deepseek-ai/dsh-session');
  if (sessions.SessionStore) {
    await root.plugin(sessions.SessionStore).await();
    return async seed => root.sessions.create(undefined, { seed });
  }
  const { SessionStore } = await import('@deepseek-ai/dsh-session-store');
  const { PersistedSessionDataService } = await import('@deepseek-ai/dsh-session-data-persisted');
  await root.plugin(SessionStore).await();
  await root.plugin(PersistedSessionDataService).await();
  return async seed => {
    const data = await root.sessionData.create(`offline-${randomUUID()}`, {}, { seed });
    root.effect(() => () => data.close());
    const session = root.sessions.prepare(data, { mode: seed ? 'restore' : 'create' });
    await data.flush();
    root.effect(() => root.sessions.enter(session));
    root.sessions.announce(session);
    return session;
  };
}
