import {
  WATCHLIST_LAYER_ID,
  watchlistExtent,
} from '../layers/watchlist/model.js';
import { flyToLibraryExtent } from '../library/camera.js';
import { groundAtViewCentre } from '../render/viewCentre.js';

/**
 * Join Ripple's watchlist window (src/ui/stores/watchlist.js) to the map:
 * draw a saved list, fly to an item, and read the middle of the view for a
 * new item's position.
 * @param {{ viewer: object, dataManager: object, navigation: object, store: object }} options
 * @returns {{ destroy(): void }}
 */
export function installWatchlist({ viewer, dataManager, navigation, store }) {
  const layer = dataManager.layers.get(WATCHLIST_LAYER_ID)?.module;
  if (!layer) return { destroy() {} };
  const token = store.connect({
    async show(items) {
      try {
        await layer.showItems(viewer, items);
      } catch (error) {
        // The list is saved; only its drawing failed, and the layer keeps
        // what it drew before.
        console.warn('[Ripple] watchlist not redrawn:', error.message);
      }
    },
    async flyTo(item) {
      const extent = watchlistExtent(item);
      if (!extent) return false;
      await dataManager.setEnabled(WATCHLIST_LAYER_ID, true, {
        origin: 'user',
      });
      // An immediate navigation, so Cockpit can refuse it and a followed
      // aircraft or ship is let go first.
      return (
        navigation.runImmediateNavigation('layer', () =>
          flyToLibraryExtent(viewer, extent),
        ) !== false
      );
    },
    viewCentre: () => groundAtViewCentre(viewer),
  });
  return { destroy: () => store.detach(token) };
}
