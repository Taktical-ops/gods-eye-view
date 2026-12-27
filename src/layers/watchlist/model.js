/**
 * @module layers/watchlist/model
 * @description Ripple's watchlist: the places, suppliers, routes and
 * materials one person chose. This file is the one set of rules for what an
 * item may hold. The browser form, the file import and the local server all
 * call it, so none of them can accept an item the others would refuse.
 *
 * Pure: no Cesium, DOM, network or Node imports.
 *
 * Text in an item is shown as text only. It is never run or followed as an
 * instruction, whoever wrote the file it came from.
 */
import { destinationPoint, isGeoPoint } from '../../geoDistance.js';
import { featureExtent } from '../../library/extent.js';
import { parseCsvRows } from '../../library/formats.js';

export const WATCHLIST_LAYER_ID = 'watchlist';
/** The shape of the saved file; raise it when that shape changes. */
export const WATCHLIST_VERSION = 1;

/** A material has no place of its own: it links the items that name it. */
export const WATCHLIST_KINDS = Object.freeze([
  'place',
  'supplier',
  'route',
  'material',
]);

export const WATCHLIST_LIMITS = Object.freeze({
  items: 1000,
  name: 120,
  notes: 500,
  materials: 12,
  material: 40,
  routePoints: 50,
  radiusKm: 2000,
  /** The largest file import reads, in characters. */
  file: 2 * 1024 * 1024,
});

/** Pin and line colours, by kind. */
export const WATCHLIST_COLORS = Object.freeze({
  place: '#ffd166',
  supplier: '#06d6a0',
  route: '#c792ea',
});

const KIND_NAMES = Object.freeze({
  place: 'Place',
  supplier: 'Supplier',
  route: 'Route',
  material: 'Material',
});
/** Vertices of an alert radius drawn as a ring. */
const RING_POINTS = 64;
const KM_PER_DEGREE = 111.32;
const ID_RE = /^[A-Za-z0-9-]{1,64}$/;
// Control characters, and the invisible marks that reorder or hide text.
const UNSAFE_TEXT_RE =
  // eslint-disable-next-line no-control-regex
  /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]+/g;

/** An item the rules refuse; its message is written for the person. */
export class WatchlistError extends Error {
  constructor(message) {
    super(message);
    this.name = 'WatchlistError';
  }
}

const cleanText = (value) =>
  typeof value === 'string' || typeof value === 'number'
    ? String(value).replace(UNSAFE_TEXT_RE, ' ').replace(/\s+/g, ' ').trim()
    : '';

/**
 * A number from a number or a plain decimal string. Not `parseFloat`, which
 * reads "29.7 N" as 29.7 and "1,5" as 1, putting an item in the wrong place
 * without saying so.
 */
function readNumber(value) {
  if (typeof value === 'number') return value;
  const text = typeof value === 'string' ? value.trim() : '';
  return /^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(text) ? Number(text) : NaN;
}

function readPoint(lat, lon) {
  const point = { lat: readNumber(lat), lon: readNumber(lon) };
  return isGeoPoint(point) ? point : null;
}

function readMaterials(value) {
  const list = Array.isArray(value) ? value : String(value ?? '').split(/[;,]/);
  const names = [
    ...new Set(list.map((name) => cleanText(name).toLowerCase())),
  ].filter(Boolean);
  if (names.length > WATCHLIST_LIMITS.materials)
    throw new WatchlistError(
      `An item can list up to ${WATCHLIST_LIMITS.materials} materials.`,
    );
  if (names.some((name) => name.length > WATCHLIST_LIMITS.material))
    throw new WatchlistError(
      `A material name can be up to ${WATCHLIST_LIMITS.material} characters.`,
    );
  return names;
}

function readRadius(value) {
  if (value === null || value === undefined || value === '') return null;
  const radius = readNumber(value);
  if (!(radius > 0) || radius > WATCHLIST_LIMITS.radiusKm)
    throw new WatchlistError(
      `The alert radius must be above 0 and at most ${WATCHLIST_LIMITS.radiusKm} km.`,
    );
  return radius;
}

/**
 * Check one item and return a clean copy holding only the known fields.
 * @param {object} raw
 * @param {{ createId?: () => string }} [options] Names an item that has no id.
 * @returns {object}
 * @throws {WatchlistError} Saying what to correct.
 */
export function normalizeWatchlistItem(raw, { createId } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    throw new WatchlistError('This is not a watchlist item.');
  const kind = cleanText(raw.kind).toLowerCase();
  if (!WATCHLIST_KINDS.includes(kind))
    throw new WatchlistError(
      `Kind must be one of: ${WATCHLIST_KINDS.join(', ')}.`,
    );
  const name = cleanText(raw.name);
  if (!name) throw new WatchlistError('Give the item a name.');
  if (name.length > WATCHLIST_LIMITS.name)
    throw new WatchlistError(
      `A name can be up to ${WATCHLIST_LIMITS.name} characters.`,
    );
  const notes = cleanText(raw.notes);
  if (notes.length > WATCHLIST_LIMITS.notes)
    throw new WatchlistError(
      `Notes can be up to ${WATCHLIST_LIMITS.notes} characters.`,
    );
  const id = raw.id ?? createId?.();
  if (typeof id !== 'string' || !ID_RE.test(id))
    throw new WatchlistError('The item has no valid id.');

  const item = { id, kind, name, notes };
  if (kind === 'material') return item;
  item.materials = readMaterials(raw.materials);
  item.radiusKm = readRadius(raw.radiusKm);
  if (kind === 'route') {
    const points = Array.isArray(raw.points) ? raw.points : [];
    if (points.length < 2 || points.length > WATCHLIST_LIMITS.routePoints)
      throw new WatchlistError(
        `A route needs 2 to ${WATCHLIST_LIMITS.routePoints} points.`,
      );
    item.points = points.map((point, index) => {
      const read = readPoint(point?.lat, point?.lon);
      if (!read)
        throw new WatchlistError(
          `Route point ${index + 1} needs a latitude from -90 to 90 and a longitude from -180 to 180.`,
        );
      return read;
    });
    return item;
  }
  const point = readPoint(raw.lat, raw.lon);
  if (!point)
    throw new WatchlistError(
      'Enter a latitude from -90 to 90 and a longitude from -180 to 180.',
    );
  return Object.assign(item, point);
}

/**
 * Check a whole list. One bad item refuses the list, so a save never drops
 * an item without saying so.
 * @param {unknown} list
 * @returns {object[]}
 */
export function normalizeWatchlist(list) {
  if (!Array.isArray(list))
    throw new WatchlistError('The watchlist is not a list.');
  if (list.length > WATCHLIST_LIMITS.items)
    throw new WatchlistError(
      `The watchlist can hold up to ${WATCHLIST_LIMITS.items} items.`,
    );
  const ids = new Set();
  return list.map((raw) => {
    const item = normalizeWatchlistItem(raw);
    if (ids.has(item.id))
      throw new WatchlistError('Two watchlist items share one id.');
    ids.add(item.id);
    return item;
  });
}

/** Read a route typed as "lat, lon" points, one per line or split by ";". */
export function parseRoutePoints(text) {
  return String(text ?? '')
    .split(/[;\n]/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const [lat, lon, ...rest] = part.split(/[\s,]+/);
      return rest.length ? { lat: NaN, lon: NaN } : { lat, lon };
    });
}

/** A route's points as `parseRoutePoints` reads them. */
export function formatRoutePoints(points = []) {
  return points.map(({ lat, lon }) => `${lat}, ${lon}`).join('\n');
}

const COLUMNS = Object.freeze({
  kind: ['kind', 'type'],
  name: ['name', 'title'],
  lat: ['lat', 'latitude'],
  lon: ['lon', 'lng', 'long', 'longitude'],
  radiusKm: ['radius_km', 'radiuskm', 'radius'],
  materials: ['materials', 'material'],
  notes: ['notes', 'note'],
  points: ['points', 'route'],
});

/** A file's record under our field names, whatever its case. */
function readRecord(record) {
  const lower = new Map(
    Object.entries(record ?? {}).map(([key, value]) => [
      key.trim().toLowerCase(),
      value,
    ]),
  );
  return Object.fromEntries(
    Object.entries(COLUMNS).map(([field, names]) => [
      field,
      names.map((name) => lower.get(name)).find((value) => value != null),
    ]),
  );
}

function csvRecords(text) {
  const [header, ...rows] = parseCsvRows(text);
  if (!header) throw new WatchlistError('The file is empty.');
  const names = header.map((name) => name.trim());
  const read = readRecord(Object.fromEntries(names.map((name) => [name, ''])));
  if (read.name === undefined)
    throw new WatchlistError('The CSV needs a "name" column.');
  return rows.map((values, index) => {
    const record = readRecord(
      Object.fromEntries(names.map((name, at) => [name, values[at] ?? ''])),
    );
    const points = parseRoutePoints(record.points);
    return {
      // The header is row 1, as a spreadsheet counts.
      where: `Row ${index + 2}`,
      raw: {
        ...record,
        points,
        kind: record.kind || (points.length ? 'route' : 'supplier'),
      },
    };
  });
}

function geojsonRecords(text) {
  let payload;
  try {
    payload = JSON.parse(text.replace(/^\ufeff/, ''));
  } catch {
    throw new WatchlistError('The file is not valid GeoJSON.');
  }
  const features =
    payload?.type === 'FeatureCollection' && Array.isArray(payload.features)
      ? payload.features
      : payload?.type === 'Feature'
        ? [payload]
        : null;
  if (!features) throw new WatchlistError('The file is not valid GeoJSON.');
  return features.map((feature, index) => {
    const record = readRecord(feature?.properties);
    const { type, coordinates } = feature?.geometry ?? {};
    const route = type === 'LineString' && Array.isArray(coordinates);
    const point = type === 'Point' && Array.isArray(coordinates);
    const kind = cleanText(record.kind).toLowerCase();
    return {
      where: `Feature ${index + 1}`,
      raw: {
        ...record,
        lat: point ? coordinates[1] : undefined,
        lon: point ? coordinates[0] : undefined,
        points: route
          ? coordinates.map((at) => ({ lat: at?.[1], lon: at?.[0] }))
          : [],
        kind: kind || (route ? 'route' : 'supplier'),
      },
    };
  });
}

/**
 * Read an import file. A record that cannot be used is reported with its row
 * and reason, and the rest still import. A record with only an address is
 * refused rather than looked up: a lookup would send it to an outside
 * service.
 * @param {string} text
 * @param {{ fileName?: string, createId: () => string }} options
 * @returns {{ items: object[], problems: string[] }}
 */
export function parseWatchlistFile(text, { fileName = '', createId }) {
  if (text.length > WATCHLIST_LIMITS.file)
    throw new WatchlistError('The file is too large.');
  const json =
    /\.(?:geo)?json$/i.test(fileName) || /^\ufeff?\s*[{[]/.test(text);
  let records;
  try {
    records = json ? geojsonRecords(text) : csvRecords(text);
  } catch (error) {
    if (error instanceof WatchlistError) throw error;
    throw new WatchlistError('The file could not be read as CSV.');
  }
  const items = [];
  const problems = [];
  for (const { where, raw } of records) {
    try {
      items.push(
        normalizeWatchlistItem({ ...raw, id: undefined }, { createId }),
      );
    } catch (error) {
      if (!(error instanceof WatchlistError)) throw error;
      problems.push(`${where}: ${error.message}`);
    }
  }
  return { items, problems };
}

/** Same kind, name and position: importing it again updates it. */
const identityOf = (item) =>
  JSON.stringify([
    item.kind,
    item.name.toLowerCase(),
    item.lat ?? null,
    item.lon ?? null,
    (item.points ?? []).map(({ lat, lon }) => [lat, lon]),
  ]);

/**
 * Add imported items to a list. An item already there is updated and keeps
 * its id, so importing a corrected file does not make duplicates.
 * @returns {{ items: object[], added: number, updated: number }}
 */
export function mergeWatchlist(current, imported) {
  const items = [...current];
  const at = new Map(items.map((item, index) => [identityOf(item), index]));
  let added = 0;
  const updated = new Set();
  for (const item of imported) {
    const key = identityOf(item);
    const index = at.get(key);
    if (index === undefined) {
      at.set(key, items.length);
      items.push(item);
      added += 1;
    } else {
      items[index] = { ...item, id: items[index].id };
      if (index < current.length) updated.add(index);
    }
  }
  return { items, added, updated: updated.size };
}

/** The line under an item's name, on its map label and in the list. */
export function watchlistDetail(item) {
  const parts = [KIND_NAMES[item.kind]];
  if (item.materials?.length) parts.push(item.materials.join(', '));
  if (item.radiusKm) parts.push(`${item.radiusKm} km alert radius`);
  return parts.join(' · ');
}

/** The alert radius round a point, as closed GeoJSON line coordinates. */
function ringRound({ lat, lon }, radiusKm) {
  const ring = [];
  for (let step = 0; step <= RING_POINTS; step++) {
    const bearing = (step * 360) / RING_POINTS;
    const at = destinationPoint(lat, lon, bearing, radiusKm * 1000);
    // Longitudes are not wrapped, so a ring over the date line stays whole.
    ring.push([at.lon, at.lat]);
  }
  return ring;
}

/**
 * The items as GeoJSON features for the shared GeoJSON layer. Materials have
 * no place, so they are not drawn.
 * @param {object[]} items
 * @returns {object[]}
 */
export function watchlistFeatures(items) {
  return items
    .filter(({ kind }) => kind !== 'material')
    .map((item) => {
      const color = WATCHLIST_COLORS[item.kind];
      const start = item.points?.[0] ?? item;
      const geometries = [
        { type: 'Point', coordinates: [start.lon, start.lat] },
      ];
      if (item.points)
        geometries.push({
          type: 'LineString',
          coordinates: item.points.map(({ lat, lon }) => [lon, lat]),
        });
      else if (item.radiusKm)
        geometries.push({
          type: 'LineString',
          coordinates: ringRound(item, item.radiusKm),
        });
      return {
        type: 'Feature',
        id: item.id,
        geometry:
          geometries.length > 1
            ? { type: 'GeometryCollection', geometries }
            : geometries[0],
        properties: {
          name: item.name,
          kind: item.kind,
          materials: (item.materials ?? []).join(', '),
          notes: item.notes,
          stroke: color,
          'stroke-width': item.points ? 3 : 1.5,
          __gevDetails: [watchlistDetail(item), 'Entered by me'],
        },
      };
    });
}

/**
 * The box round an item, in degrees, for flying to it; null for a material.
 * `east` may pass 180 for a box over the date line.
 */
export function watchlistExtent(item) {
  if (item.kind === 'material') return null;
  const coordinates = (item.points ?? [item]).map(({ lat, lon }) => [lon, lat]);
  const box = featureExtent([{ geometry: { coordinates } }]);
  // At least 25 km round a point, so the flight does not end at street level.
  const pad = Math.max(item.radiusKm ?? 0, 25) / KM_PER_DEGREE;
  const widest = Math.max(Math.abs(box.south), Math.abs(box.north));
  const padLon = pad / Math.max(Math.cos((widest * Math.PI) / 180), 0.05);
  return {
    west: box.west - padLon,
    east: box.east + padLon,
    south: Math.max(box.south - pad, -90),
    north: Math.min(box.north + pad, 90),
  };
}
