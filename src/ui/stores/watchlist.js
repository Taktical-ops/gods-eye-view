import { defineStore } from 'pinia';
import { computed, ref, shallowRef } from 'vue';
import {
  mergeWatchlist,
  normalizeWatchlistItem,
  parseWatchlistFile,
} from '../../layers/watchlist/model.js';
import { createOwners } from './owners.js';

const WATCHLIST_URL = '/api/ripple/watchlist';
const createId = () => globalThis.crypto.randomUUID();

/**
 * Ripple's watchlist as its window edits it: the saved items and the calls
 * that change them. Every change saves the whole list to the local server
 * first and shows it only once saved, so the window never shows an item that
 * a restart would lose. The application answers the map actions (`show`,
 * `flyTo`, `viewCentre`; src/app/watchlist.js).
 */
export const useWatchlistStore = defineStore('gev-watchlist', () => {
  const open = ref(false);
  const items = shallowRef([]);
  const revision = ref(null);
  const busy = ref(false);
  /** The last problem or result, as shown in the window. */
  const problem = ref('');
  const message = ref('');
  /** Records of the last import that could not be used. */
  const skipped = shallowRef([]);
  const owners = createOwners();
  const loaded = computed(() => revision.value !== null);

  async function request(init) {
    let response;
    try {
      response = await fetch(WATCHLIST_URL, init);
    } catch {
      throw new Error('The app’s local server is not answering.');
    }
    const body = await response.json().catch(() => null);
    if (!response.ok || !body)
      throw Object.assign(
        new Error(
          body?.error || `The local server answered ${response.status}.`,
        ),
        { code: body?.code },
      );
    items.value = body.items;
    revision.value = body.revision;
    await owners.act('show', body.items);
  }

  /** Run one operation at a time; its failure becomes `problem`. */
  async function run(operation) {
    if (busy.value) return false;
    busy.value = true;
    problem.value = '';
    message.value = '';
    skipped.value = [];
    try {
      await operation();
      return true;
    } catch (failure) {
      problem.value = failure.message;
      return false;
    } finally {
      busy.value = false;
    }
  }

  async function save(next) {
    try {
      await request({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ revision: revision.value, items: next }),
      });
    } catch (failure) {
      if (failure.code === 'conflict') await request();
      throw failure;
    }
  }

  const load = () => run(() => request());

  /** Add an item, or replace the one with the same id. */
  const put = (raw) =>
    run(async () => {
      const item = normalizeWatchlistItem(raw, { createId });
      const known = items.value.some(({ id }) => id === item.id);
      await save(
        known
          ? items.value.map((old) => (old.id === item.id ? item : old))
          : [...items.value, item],
      );
      message.value = known ? `Saved ${item.name}.` : `Added ${item.name}.`;
    });

  const remove = (id) =>
    run(async () => {
      const item = items.value.find((old) => old.id === id);
      if (!item) return;
      await save(items.value.filter((old) => old.id !== id));
      message.value = `Deleted ${item.name}.`;
    });

  /** Import a CSV or GeoJSON file; it is read here and sent nowhere else. */
  const importFile = (file) =>
    run(async () => {
      const read = parseWatchlistFile(await file.text(), {
        fileName: file.name,
        createId,
      });
      const merged = mergeWatchlist(items.value, read.items);
      if (read.items.length) await save(merged.items);
      skipped.value = read.problems;
      message.value = `${merged.added} added, ${merged.updated} updated, ${read.problems.length} skipped.`;
    });

  return {
    open,
    items,
    loaded,
    busy,
    problem,
    message,
    skipped,
    load,
    put,
    remove,
    importFile,
    connect: owners.connect,
    detach: owners.detach,
    act: owners.act,
  };
});
