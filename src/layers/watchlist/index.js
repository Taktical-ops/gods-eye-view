/**
 * @module layers/watchlist
 * @description Ripple's Watchlist layer: my places, suppliers and routes,
 * drawn by the shared GeoJSON layer. It reads the list from the local server
 * when switched on; `showItems` swaps in an edited list.
 *
 * The list is private, which shapes two things here:
 *  - It is registered local-only (../../data/localOnlyLayers.js), so neither
 *    the list nor whether the layer is on goes into a share link.
 *  - Its items never enter the shared context store, and it lists no records.
 *    Voice and chat read both to answer "what is this?" and send the answer
 *    to OpenAI or Gemini. The cost: a click on a pin opens no card.
 * A map screenshot sent to voice still shows whatever is on screen.
 */
import { createLocalGeoJsonLayer } from '../../data/localGeojsonCore.js';
import {
  WATCHLIST_COLORS,
  WATCHLIST_LAYER_ID,
  watchlistFeatures,
} from './model.js';

const WATCHLIST_URL = '/api/ripple/watchlist';

/** Stands in for the shared context store (see above). */
const NO_CONTEXT = Object.freeze({
  registerEntityContext: () => null,
  selectEntityContext: () => null,
  getSelectedEntityContext: () => null,
  clearSelectedEntityContextForLayer: () => {},
  removeEntityContextsForLayer: () => {},
});

/**
 * @param {object} services The shared GeoJSON layer's services.
 * @param {{ fetchImpl?: typeof fetch, inputFor?: Function }} [options]
 *   `inputFor` is the pointer input the pins' clicks come through, for tests.
 */
export function createWatchlistLayer(
  services,
  { fetchImpl = (...args) => globalThis.fetch(...args), inputFor } = {},
) {
  const layer = createLocalGeoJsonLayer(
    {
      id: WATCHLIST_LAYER_ID,
      url: null,
      name: 'Watchlist',
      color: WATCHLIST_COLORS.place,
      icon: '★',
      source: 'Entered by me',
      ...(inputFor ? { inputFor } : {}),
      featureColor: ({ kind }) => WATCHLIST_COLORS[kind] ?? null,
      loadFeatures: async ({ signal }) => {
        const response = await fetchImpl(WATCHLIST_URL, { signal });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const { items } = await response.json();
        return watchlistFeatures(items);
      },
    },
    { ...services, ...NO_CONTEXT },
  );
  return Object.assign(layer, {
    // Absent, not empty: an empty list would read as "none in view".
    getAnalystRecords: undefined,
    getSeenRecords: undefined,
    /** Draw this list now if the layer is on, else on its next switch-on. */
    showItems: (viewer, items) =>
      layer.replaceFeatures(viewer, watchlistFeatures(items)),
  });
}
