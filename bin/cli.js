#!/usr/bin/env node
import path from 'node:path';
import { parseArgs } from 'node:util';
import { startServer } from '../lib/server.js';

const HELP = `strapi-cherry-pick - push single Strapi 5 entries from one server to another

Usage
  strapi-cherry-pick            open the app
  strapi-cherry-pick --demo     try it with two fake servers

Options
  --port <n>       local port (default 4555)
  --backups <dir>  where backups go (default ./cherry-pick-backups)
  -h, --help

Environment (optional, so you do not have to paste them)
  SOURCE_URL  SOURCE_TOKEN  TARGET_URL  TARGET_TOKEN`;

try {
  const { values: v } = parseArgs({
    options: {
      port: { type: 'string', default: '4555' },
      backups: { type: 'string', default: 'cherry-pick-backups' },
      demo: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (v.help) {
    console.log(HELP);
    process.exit(0);
  }
  const port = Number(v.port);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error('--port must be a number from 0 to 65535');
  }
  const e = process.env;
  let defaults = {
    source: { url: e.SOURCE_URL, token: e.SOURCE_TOKEN },
    target: { url: e.TARGET_URL, token: e.TARGET_TOKEN },
  };
  if (v.demo) defaults = await (await import('../demo/mock.js')).startDemo();
  const { url } = await startServer({
    port,
    backupDir: path.resolve(v.backups),
    defaults,
    demo: !!v.demo,
  });
  console.log(`\n  Open ${url}\n  Backups: ${path.resolve(v.backups)}\n  Press Ctrl+C to stop.\n`);
} catch (e) {
  console.error(e.code === 'EADDRINUSE' ? 'That port is in use. Try --port 4556' : e.message);
  process.exit(1);
}
