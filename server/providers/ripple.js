/**
 * Ripple's watchlist file, read and saved at `/api/ripple/watchlist`.
 *
 * The list says who I buy from, so it is treated like a credential:
 *  - it lives in `~/.ripple/`, outside the repository, where Git cannot see it;
 *  - only this computer may ask for it, through the same gate as Provider
 *    Settings (`admitKeySetupRequest`), which refuses other devices, other
 *    websites and any tunnel;
 *  - errors never repeat its contents.
 */
import { promises as fsp } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { admitKeySetupRequest } from '../../src/keySetupCore.mjs';
import {
  WATCHLIST_VERSION,
  WatchlistError,
  normalizeWatchlist,
} from '../../src/layers/watchlist/model.js';
import { writeJsonAtomic } from './common/http.js';
import { readRequestBody } from './common/request.js';

export const WATCHLIST_ROUTE = '/api/ripple/watchlist';
const MAX_BODY_BYTES = 8 * 1024 * 1024;

class RippleError extends Error {
  constructor(status, code, message) {
    super(message);
    Object.assign(this, { status, code });
  }
}

/**
 * The saved list. Each save raises `revision`, and a save must name the
 * revision it started from, so two open tabs cannot overwrite each other.
 * @param {string} directory
 */
export function createWatchlistFile(directory) {
  const file = path.join(directory, 'watchlist.json');
  let queue = Promise.resolve();

  async function read() {
    let text;
    try {
      text = await fsp.readFile(file, 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') return { revision: 0, items: [] };
      throw error;
    }
    try {
      const saved = JSON.parse(text);
      if (saved.version !== WATCHLIST_VERSION)
        throw new WatchlistError('Unknown version.');
      if (!Number.isSafeInteger(saved.revision) || saved.revision < 1)
        throw new WatchlistError('No revision.');
      return {
        revision: saved.revision,
        items: normalizeWatchlist(saved.items),
      };
    } catch {
      // Never treated as empty: the next save would then replace it.
      throw new RippleError(
        500,
        'unreadable',
        'The saved watchlist file is damaged, so nothing was changed. The copy before the last save is watchlist.previous.json, in the same folder.',
      );
    }
  }

  async function write(revision, items) {
    const current = await read();
    if (revision !== current.revision)
      throw new RippleError(
        409,
        'conflict',
        'The watchlist changed in another window. It has been reloaded; make your change again.',
      );
    const next = {
      version: WATCHLIST_VERSION,
      revision: current.revision + 1,
      items: normalizeWatchlist(items),
    };
    await fsp.mkdir(directory, { recursive: true, mode: 0o700 });
    if (current.revision > 0)
      await fsp.copyFile(file, path.join(directory, 'watchlist.previous.json'));
    await writeJsonAtomic(file, next);
    return { revision: next.revision, items: next.items };
  }

  return {
    read,
    /** Saves run one at a time, so each checks the revision the last wrote. */
    save(revision, items) {
      const saving = queue.then(() => write(revision, items));
      queue = saving.catch(() => {});
      return saving;
    },
  };
}

/**
 * @param {{ directory?: string, env?: object }} [options]
 * @returns {(req: object, res: object) => Promise<void>}
 */
export function createWatchlistHandler({
  directory = path.join(homedir(), '.ripple'),
  env = process.env,
} = {}) {
  const store = createWatchlistFile(directory);

  async function answer(req) {
    const admitted = admitKeySetupRequest({
      method: req.method,
      remoteAddress: req.socket?.remoteAddress,
      hostHeader: req.headers?.host,
      protocol: req.socket?.encrypted ? 'https:' : 'http:',
      origin: req.headers?.origin,
      contentType: req.headers?.['content-type'],
      proxyHeaders: req.headers || {},
      // A computer trusted with key setup is not thereby trusted with this.
      env: { ...env, GEV_KEY_SETUP_TRUSTED_PEERS: '' },
    });
    if (!admitted.ok)
      throw new RippleError(
        admitted.status,
        admitted.code,
        'The watchlist answers only the app on this computer.',
      );
    if (req.method === 'GET') return store.read();
    if (req.method !== 'POST')
      throw new RippleError(405, 'method', 'Method not allowed.');
    let body;
    try {
      body = JSON.parse(await readRequestBody(req, MAX_BODY_BYTES));
    } catch (error) {
      if (error.code === 'BODY_TOO_LARGE')
        throw new RippleError(413, 'too-large', 'The watchlist is too large.');
      throw new RippleError(400, 'invalid', 'The request is not valid JSON.');
    }
    return store.save(body?.revision, body?.items);
  }

  return async (req, res) => {
    let status = 200;
    let body;
    try {
      body = await answer(req);
    } catch (error) {
      if (error instanceof WatchlistError) {
        status = 400;
        body = { code: 'invalid', error: error.message };
      } else if (error instanceof RippleError) {
        status = error.status;
        body = { code: error.code, error: error.message };
      } else {
        // The error code only: a message could carry the home folder's path.
        console.warn('[Ripple] watchlist failed:', error?.code || 'unknown');
        status = 500;
        body = {
          code: 'storage',
          error: 'The watchlist file could not be read or saved.',
        };
      }
    }
    res.writeHead(status, {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    });
    res.end(JSON.stringify(body));
  };
}

/**
 * Vite plugin mounting {@link WATCHLIST_ROUTE} in dev and preview.
 * @param {object} [options] Passed to {@link createWatchlistHandler}.
 * @returns {import('vite').Plugin}
 */
export function rippleProxy(options) {
  const install = (server) => {
    server.middlewares.use(WATCHLIST_ROUTE, createWatchlistHandler(options));
  };
  return {
    name: 'ripple-watchlist',
    configureServer: install,
    configurePreviewServer: install,
  };
}
