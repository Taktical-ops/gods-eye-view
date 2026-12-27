import test from 'node:test';
import assert from 'node:assert/strict';
import { localGeoJsonServices } from '../../app/localGeojsonServices.js';
import { getContextStore } from '../../data/contextStore.js';
import { bindFakeGroundRenderer } from '../../testSupport/fakeGroundRenderer.mjs';
import { createWatchlistLayer } from './index.js';

const item = (name) => ({
  id: name,
  kind: 'supplier',
  name,
  notes: '',
  materials: ['copper'],
  radiusKm: 10,
  lat: 0,
  lon: 0.6,
});

function harness(t, answer) {
  const previousWindow = globalThis.window;
  globalThis.window = { dispatchEvent() {} };
  const viewer = {};
  const fake = bindFakeGroundRenderer(viewer, {
    eye: { lon: 0.6, lat: 0, height: 50_000 },
  });
  const layer = createWatchlistLayer(
    {
      ...localGeoJsonServices,
      overlayHost: { setVisible() {}, setEntries() {}, clearSource() {} },
    },
    {
      fetchImpl: async () => answer,
      inputFor: () => ({ onClick: () => () => {}, onPointer: () => () => {} }),
    },
  );
  t.after(() => {
    layer.destroy(viewer);
    fake.unbind();
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  });
  return { layer, viewer };
}

test('items are drawn, but voice, chat and Context find nothing to read', async (t) => {
  const { layer, viewer } = harness(
    t,
    Response.json({ revision: 1, items: [item('A')] }),
  );
  await layer.enable(viewer);
  assert.equal(layer.getStats().count, 1);
  await layer.showItems(viewer, [item('A'), item('B')]);
  assert.equal(layer.getStats().count, 2);
  assert.equal(getContextStore().entities.size, 0);
  assert.equal(layer.getAnalystRecords, undefined);
  assert.equal(layer.getSeenRecords, undefined);
});

test('a refused list is an error, not an empty map', async (t) => {
  const { layer, viewer } = harness(t, new Response('{}', { status: 500 }));
  await layer.enable(viewer).catch(() => {});
  assert.ok(layer.getStats().error);
});
