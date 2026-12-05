// The one way to change a photo record. Each field has a policy: 'sync' fields go to the online
// library and move "updated at" (newest wins when devices merge); 'sidecar' fields are written to
// the photo's XMP sidecar; anything not listed stays on this device.
export const FIELDS = {
  rating: 'sync+sidecar', flag: 'sync+sidecar', params: 'sync+sidecar', edited: 'sync',
  label: 'sidecar', keywords: 'sidecar',
  snapshots: 'local',   // not synced yet: a product decision, a one-word change here
};
const has = (k, what) => (FIELDS[k] || 'local').includes(what);
export const SYNCED = Object.keys(FIELDS).filter((k) => has(k, 'sync'));

// An object value always counts as changed: the editor changes an edit in place.
// `from`: 'remote' for a change that came from another device or a backup (written here, not sent
// back); 'sidecar' for one read from the sidecar (synced, but not written back over the file).
export function createPhotoStore({ catalog, cloud, sidecar, now = Date.now }) {
  return {
    update(photo, patch, { from } = {}) {
      const keys = Object.keys(patch);
      const sync = !from || from === 'sidecar' ? keys.some((k) => has(k, 'sync') && (photo[k] !== patch[k] || typeof patch[k] === 'object')) : false;
      const side = !from && keys.some((k) => has(k, 'sidecar'));
      Object.assign(photo, patch);
      if (sync) photo.updatedAt = now();
      const written = catalog.updatePhoto(photo.id, sync ? { ...patch, updatedAt: photo.updatedAt } : patch);
      if (sync) cloud.pushPhoto(photo);
      if (side) sidecar(photo);
      return written;
    },
  };
}
