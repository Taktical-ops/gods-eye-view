<script setup>
import { computed, nextTick, reactive, ref, useTemplateRef } from 'vue';
import {
  WATCHLIST_LIMITS,
  formatRoutePoints,
  parseRoutePoints,
  watchlistDetail,
} from '../../../layers/watchlist/model.js';
import UiButton from '../../kit/UiButton.vue';
import UiCloseButton from '../../kit/UiCloseButton.vue';
import UiDialog from '../../kit/UiDialog.vue';
import UiIcon from '../../kit/UiIcon.vue';
import UiSelect from '../../kit/UiSelect.js';
import { useWatchlistStore } from '../../stores/watchlist.js';

// TOOLS ▸ Map tools ▸ Watchlist: the button and the window that adds, edits,
// deletes and imports Ripple's items. Ripple is a personal, English-only
// extension, so its text is marked translate="no" rather than added to the
// translation catalogs.
const store = useWatchlistStore();

const KINDS = [
  { value: 'supplier', label: 'Supplier' }, // i18n-ignore: English-only extension
  { value: 'place', label: 'Place' }, // i18n-ignore: English-only extension
  { value: 'route', label: 'Route' }, // i18n-ignore: English-only extension
  { value: 'material', label: 'Material' }, // i18n-ignore: English-only extension
];
const blank = () => ({
  id: null,
  kind: 'supplier',
  name: '',
  lat: '',
  lon: '',
  radiusKm: '',
  materials: '',
  points: '',
  notes: '',
});

const root = useTemplateRef('root');
const nameField = useTemplateRef('nameField');
const picker = useTemplateRef('picker');
const form = reactive(blank());
/** The item whose Delete was pressed once and waits for the second press. */
const deleting = ref(null);
const hasPoint = computed(
  () => form.kind === 'place' || form.kind === 'supplier',
);
const sorted = computed(() =>
  [...store.items].sort((a, b) => a.name.localeCompare(b.name)),
);

/** Whether the window has been opened: until then the page holds no dialog. */
const opened = ref(false);
function openWindow() {
  opened.value = true;
  store.open = true;
  void store.load();
}
function reset() {
  Object.assign(form, blank());
}
function edit(item) {
  deleting.value = null;
  Object.assign(form, blank(), {
    ...item,
    radiusKm: item.radiusKm ?? '',
    materials: (item.materials ?? []).join(', '),
    points: formatRoutePoints(item.points),
  });
  void nextTick(() => nameField.value?.focus());
}
async function submit() {
  const { id, points, ...fields } = form;
  const saved = await store.put({
    ...fields,
    ...(id ? { id } : {}),
    points: parseRoutePoints(points),
  });
  if (saved) reset();
}
async function remove(item) {
  if (deleting.value !== item.id) {
    deleting.value = item.id;
    return;
  }
  deleting.value = null;
  if ((await store.remove(item.id)) && form.id === item.id) reset();
}
function useMapCentre() {
  const centre = store.act('viewCentre');
  if (!centre) return;
  const lat = centre.lat.toFixed(5);
  const lon = centre.lon.toFixed(5);
  if (hasPoint.value) Object.assign(form, { lat, lon });
  else form.points = [form.points.trim(), `${lat}, ${lon}`].filter(Boolean).join('\n');
}
async function pick() {
  const file = picker.value.files?.[0];
  if (file) await store.importFile(file);
  // Cleared, so the same corrected file can be picked again.
  if (picker.value) picker.value.value = '';
}
function fly(item) {
  store.open = false;
  void store.act('flyTo', item);
}
function onClosed() {
  deleting.value = null;
  const active = document.activeElement;
  if (
    !active ||
    active === document.body ||
    root.value?.element?.contains(active)
  )
    document.getElementById('watchlist-button')?.focus();
}
</script>

<template>
  <div class="pp-toggle-group" translate="no">
    <UiButton
      id="watchlist-button"
      class="pp-toggle-btn"
      aria-haspopup="dialog"
      title="Add, edit and import the places, suppliers, materials and routes you watch"
      @click="openWindow"
    >
      <UiIcon class="pp-icon" name="star" :size="null" />
      <span class="pp-label">Watchlist</span>
    </UiButton>
    <Teleport v-if="opened" to="body">
      <UiDialog
        id="watchlist"
        ref="root"
        class="watchlist"
        data-panel-surface
        translate="no"
        aria-labelledby="watchlist-title"
        :open="store.open"
        @dismiss="store.open = false"
        @browser-close="store.open = false"
        @closed="onClosed"
      >
        <header data-panel-header>
          <h2 id="watchlist-title" class="panel-title panel-surface-title">
            WATCHLIST
          </h2>
          <UiCloseButton
            class="panel-surface-control watchlist__close"
            label="Close watchlist"
            @click="store.open = false"
          />
        </header>
        <div class="watchlist__body" data-panel-body>
          <p class="watchlist__note">
            Saved on this computer only, outside the project folder. It is left
            out of share links.
          </p>

          <form class="watchlist__form" @submit.prevent="submit">
            <h3 class="watchlist__heading">
              {{ form.id ? 'Edit item' : 'Add an item' }}
            </h3>
            <label class="watchlist__field">
              <span>Kind</span>
              <UiSelect
                v-model="form.kind"
                class="panel-surface-control"
                :options="KINDS"
              />
            </label>
            <label class="watchlist__field">
              <span>Name</span>
              <input
                ref="nameField"
                v-model="form.name"
                class="panel-surface-control"
                name="name"
                required
                autocomplete="off"
                :maxlength="WATCHLIST_LIMITS.name"
              />
            </label>
            <template v-if="hasPoint">
              <label class="watchlist__field">
                <span>Latitude</span>
                <input
                  v-model="form.lat"
                  class="panel-surface-control"
                  name="lat"
                  inputmode="text"
                  autocomplete="off"
                  placeholder="29.7604"
                />
              </label>
              <label class="watchlist__field">
                <span>Longitude</span>
                <input
                  v-model="form.lon"
                  class="panel-surface-control"
                  name="lon"
                  inputmode="text"
                  autocomplete="off"
                  placeholder="-95.3698"
                />
              </label>
            </template>
            <label
              v-if="form.kind === 'route'"
              class="watchlist__field watchlist__field--wide"
            >
              <span>Route points, in order: latitude, longitude per line</span>
              <textarea
                v-model="form.points"
                class="panel-surface-control"
                name="points"
                rows="4"
              ></textarea>
            </label>
            <UiButton
              v-if="form.kind !== 'material'"
              class="panel-surface-control watchlist__field--wide"
              @click="useMapCentre"
              >{{
                hasPoint
                  ? 'Use the middle of the map'
                  : 'Add the middle of the map as a point'
              }}</UiButton
            >
            <template v-if="form.kind !== 'material'">
              <label class="watchlist__field">
                <span>Materials, split by commas</span>
                <input
                  v-model="form.materials"
                  class="panel-surface-control"
                  name="materials"
                  autocomplete="off"
                  placeholder="copper, switchgear"
                />
              </label>
              <label class="watchlist__field">
                <span>Alert radius, km (optional)</span>
                <input
                  v-model="form.radiusKm"
                  class="panel-surface-control"
                  name="radiusKm"
                  inputmode="decimal"
                  autocomplete="off"
                />
              </label>
            </template>
            <label class="watchlist__field watchlist__field--wide">
              <span>Notes (optional)</span>
              <input
                v-model="form.notes"
                class="panel-surface-control"
                name="notes"
                autocomplete="off"
                :maxlength="WATCHLIST_LIMITS.notes"
              />
            </label>
            <div class="watchlist__actions watchlist__field--wide">
              <UiButton
                variant="primary"
                type="submit"
                :disabled="store.busy || !store.loaded"
                >{{ form.id ? 'Save changes' : 'Add item' }}</UiButton
              >
              <UiButton v-if="form.id" variant="action" @click="reset"
                >Cancel</UiButton
              >
              <UiButton
                variant="action"
                title="CSV needs the columns name, lat and lon. It can also have kind, materials, radius_km, notes and points."
                :disabled="store.busy || !store.loaded"
                @click="picker.click()"
                >Import CSV or GeoJSON</UiButton
              >
              <input
                ref="picker"
                type="file"
                accept=".csv,.json,.geojson"
                hidden
                aria-label="Choose a CSV or GeoJSON file"
                @change="pick"
              />
            </div>
          </form>

          <p v-if="store.problem" class="panel-surface-error" role="alert">
            {{ store.problem }}
          </p>
          <p class="watchlist__note" role="status">{{ store.message }}</p>
          <ul v-if="store.skipped.length" class="watchlist__skipped">
            <li v-for="line in store.skipped" :key="line">{{ line }}</li>
          </ul>

          <h3 class="watchlist__heading">My items ({{ store.items.length }})</h3>
          <ul class="watchlist__list">
            <li v-for="item in sorted" :key="item.id" class="watchlist__item">
              <div class="watchlist__text">
                <strong>{{ item.name }}</strong>
                <span>{{ watchlistDetail(item) }}</span>
                <span v-if="item.notes">{{ item.notes }}</span>
              </div>
              <UiButton
                v-if="item.kind !== 'material'"
                variant="action"
                size="compact"
                :label="`Show ${item.name} on the map`"
                @click="fly(item)"
                >Show</UiButton
              >
              <UiButton
                variant="action"
                size="compact"
                :label="`Edit ${item.name}`"
                @click="edit(item)"
                >Edit</UiButton
              >
              <UiButton
                variant="action"
                tone="danger"
                size="compact"
                :label="
                  deleting === item.id
                    ? `Confirm: delete ${item.name}`
                    : `Delete ${item.name}`
                "
                :disabled="store.busy"
                @click="remove(item)"
                >{{ deleting === item.id ? 'Confirm' : 'Delete' }}</UiButton
              >
            </li>
          </ul>
        </div>
      </UiDialog>
    </Teleport>
  </div>
</template>

<style scoped>
/* Nearly opaque: a form has to stay readable over any map. */
.watchlist {
  --glass-bg: rgba(12, 12, 20, 0.97);
  width: min(560px, calc(100vw - 32px));
  max-height: min(760px, calc(100dvh - 48px));
  margin: auto;
  color: var(--text-primary);
}
.watchlist__close {
  min-width: 30px;
  font-size: 16px;
  line-height: 1;
}
.watchlist__note {
  margin: 0 0 8px;
  color: var(--text-secondary);
  font-size: 11px;
}
.watchlist__heading {
  grid-column: 1 / -1;
  margin: 8px 0 4px;
  font-size: 12px;
}
.watchlist__form {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  margin-bottom: 8px;
}
.watchlist__field {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
  color: var(--text-secondary);
  font-size: 11px;
}
.watchlist__field--wide {
  grid-column: 1 / -1;
}
.watchlist__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.watchlist__list,
.watchlist__skipped {
  margin: 0;
  padding: 0;
  list-style: none;
  font-size: 12px;
}
.watchlist__skipped {
  max-height: 120px;
  margin-bottom: 8px;
  overflow: auto;
  color: var(--text-secondary);
}
.watchlist__item {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 0;
  border-top: 1px solid var(--glass-border);
}
.watchlist__text {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  overflow-wrap: anywhere;
}
.watchlist__text span {
  color: var(--text-secondary);
  font-size: 11px;
}
</style>
