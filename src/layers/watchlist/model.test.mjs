import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  WATCHLIST_LIMITS,
  formatRoutePoints,
  mergeWatchlist,
  normalizeWatchlist,
  normalizeWatchlistItem,
  parseRoutePoints,
  parseWatchlistFile,
  watchlistDetail,
  watchlistExtent,
  watchlistFeatures,
} from './model.js';

const ids = () => {
  let next = 0;
  return () => `id-${++next}`;
};
const supplier = (extra = {}) => ({
  id: 'a',
  kind: 'supplier',
  name: 'Sample Mill',
  lat: 33.45,
  lon: -112.07,
  ...extra,
});

test('an item keeps only the known fields, cleaned', () => {
  assert.deepEqual(
    normalizeWatchlistItem(
      supplier({
        name: '  Sample\u202e \n Mill ',
        lat: '33.45',
        materials: 'Copper; copper, Steel',
        radiusKm: '100',
        secret: 'x',
      }),
    ),
    {
      id: 'a',
      kind: 'supplier',
      name: 'Sample Mill',
      notes: '',
      materials: ['copper', 'steel'],
      radiusKm: 100,
      lat: 33.45,
      lon: -112.07,
    },
  );
});

test('a coordinate that is not a plain number in range is refused, not guessed', () => {
  for (const lat of ['', '33,45', '33.45 N', '91', null, undefined, NaN])
    assert.throws(
      () => normalizeWatchlistItem(supplier({ lat })),
      /latitude from -90 to 90/,
      String(lat),
    );
});

test('radius, name, kind and route limits are enforced', () => {
  const refuse = (extra, message) =>
    assert.throws(() => normalizeWatchlistItem(supplier(extra)), message);
  refuse({ radiusKm: 0 }, /alert radius/);
  refuse({ radiusKm: WATCHLIST_LIMITS.radiusKm + 1 }, /alert radius/);
  refuse({ name: ' ' }, /name/);
  refuse({ kind: 'person' }, /Kind must be/);
  refuse({ id: '../x' }, /id/);
  refuse({ kind: 'route', points: [{ lat: 1, lon: 2 }] }, /2 to 50 points/);
  refuse(
    {
      kind: 'route',
      points: [
        { lat: 1, lon: 2 },
        { lat: 1, lon: 200 },
      ],
    },
    /Route point 2/,
  );
});

test('a list with one bad item or a repeated id is refused whole', () => {
  assert.throws(() => normalizeWatchlist([supplier(), supplier()]), /one id/);
  assert.throws(() => normalizeWatchlist([supplier({ lat: 100 })]));
  assert.throws(() => normalizeWatchlist({}), /not a list/);
});

test('the sample CSV imports every kind', () => {
  const text = readFileSync(new URL('./sample.csv', import.meta.url), 'utf8');
  const { items, problems } = parseWatchlistFile(text, {
    fileName: 'sample.csv',
    createId: ids(),
  });
  assert.deepEqual(problems, []);
  assert.deepEqual(
    items.map(({ kind }) => kind),
    ['supplier', 'supplier', 'supplier', 'place', 'route', 'material'],
  );
  assert.deepEqual(items[4].points, [
    { lat: 29.73, lon: -95.27 },
    { lat: 32.78, lon: -96.8 },
  ]);
});

test('CSV: a row with only an address is reported, and the others import', () => {
  const { items, problems } = parseWatchlistFile(
    'Name,Latitude,Longitude,Address\nOne,1,2,\nTwo,,,1 Sample Road\n',
    { createId: ids() },
  );
  assert.deepEqual(
    items.map(({ name, kind }) => [name, kind]),
    [['One', 'supplier']],
  );
  assert.equal(problems.length, 1);
  assert.match(problems[0], /^Row 3: Enter a latitude/);
});

test('CSV without a name column, and broken JSON, say so', () => {
  const read = (text, fileName) => () =>
    parseWatchlistFile(text, { fileName, createId: ids() });
  assert.throws(read('lat,lon\n1,2', 'a.csv'), /"name" column/);
  assert.throws(read('{nope', 'a.geojson'), /not valid GeoJSON/);
  assert.throws(read('', 'a.csv'), /empty/);
});

test('GeoJSON points and lines import with longitude first', () => {
  const { items, problems } = parseWatchlistFile(
    JSON.stringify({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [2, 1] },
          properties: { name: 'P', materials: ['Steel'] },
        },
        {
          type: 'Feature',
          geometry: {
            type: 'LineString',
            coordinates: [
              [2, 1],
              [4, 3],
            ],
          },
          properties: { name: 'R' },
        },
        { type: 'Feature', geometry: null, properties: { name: 'None' } },
      ],
    }),
    { fileName: 'x.geojson', createId: ids() },
  );
  assert.equal(items[0].lat, 1);
  assert.deepEqual(items[0].materials, ['steel']);
  assert.deepEqual(items[1].points[1], { lat: 3, lon: 4 });
  assert.match(problems[0], /^Feature 3:/);
});

test('importing a file twice updates its items and keeps their ids', () => {
  const current = normalizeWatchlist([supplier()]);
  const again = normalizeWatchlistItem(supplier({ id: 'b', notes: 'new' }));
  const other = normalizeWatchlistItem(supplier({ id: 'c', lat: 40 }));
  const merged = mergeWatchlist(current, [again, other]);
  assert.equal(merged.added, 1);
  assert.equal(merged.updated, 1);
  assert.deepEqual(
    merged.items.map(({ id, notes }) => [id, notes]),
    [
      ['a', 'new'],
      ['c', ''],
    ],
  );
});

test('route points survive typing and reading back', () => {
  const points = parseRoutePoints('29.73, -95.27\n 32.78 -96.8 ;');
  assert.equal(points.length, 2);
  assert.equal(formatRoutePoints(points), '29.73, -95.27\n32.78, -96.8');
  assert.ok(Number.isNaN(parseRoutePoints('1 2 3')[0].lat));
});

test('features carry a pin, the alert ring or route line, and no material', () => {
  const items = normalizeWatchlist([
    supplier({ radiusKm: 100, materials: 'copper' }),
    { id: 'm', kind: 'material', name: 'Copper' },
    {
      id: 'r',
      kind: 'route',
      name: 'R',
      points: [
        { lat: 1, lon: 2 },
        { lat: 3, lon: 4 },
      ],
    },
  ]);
  const [pin, route, ...rest] = watchlistFeatures(items);
  assert.equal(rest.length, 0);
  assert.deepEqual(
    pin.geometry.geometries.map(({ type }) => type),
    ['Point', 'LineString'],
  );
  // Due north, 100 km is about 0.9 degrees of latitude.
  const north = pin.geometry.geometries[1].coordinates[0];
  assert.ok(Math.abs(north[1] - 34.349) < 0.01);
  assert.deepEqual(pin.properties.__gevDetails, [
    'Supplier · copper · 100 km alert radius',
    'Entered by me',
  ]);
  assert.deepEqual(route.geometry.geometries[0].coordinates, [2, 1]);
  assert.equal(watchlistDetail(items[1]), 'Material');
});

test('the box to fly to crosses the date line the short way', () => {
  const box = watchlistExtent(
    normalizeWatchlistItem({
      id: 'r',
      kind: 'route',
      name: 'R',
      points: [
        { lat: 0, lon: 179 },
        { lat: 0, lon: -179 },
      ],
    }),
  );
  assert.ok(box.east - box.west < 3);
  assert.equal(watchlistExtent({ kind: 'material' }), null);
});
