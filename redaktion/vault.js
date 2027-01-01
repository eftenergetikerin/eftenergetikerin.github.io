export const base64 = (bytes) => btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(''));
const bytes = (text) => Uint8Array.from(atob(text), (z) => z.charCodeAt(0));
const utf8 = new TextEncoder();
export const normalized = (password) => password.normalize('NFC').trim();
const gcm = (t) => ({ name: 'AES-GCM', iv: bytes(t.iv), additionalData: utf8.encode(`eft-editor|1|${t.rounds}|${t.salt}`) });
export async function deriveKey(password, { salt, rounds }, usage = 'decrypt') {
  const raw = await crypto.subtle.importKey('raw', utf8.encode(normalized(password)), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: bytes(salt), iterations: rounds }, raw, { name: 'AES-GCM', length: 256 }, false, [usage]);
}
export async function seal(password, content, { salt, rounds }) {
  const t = { rounds, salt: base64(salt), iv: base64(crypto.getRandomValues(new Uint8Array(12))) };
  const data = await crypto.subtle.encrypt(gcm(t), await deriveKey(password, t, 'encrypt'), utf8.encode(JSON.stringify(content)));
  return { ...t, data: base64(new Uint8Array(data)) };
}
export async function open(key, t) {
  try { return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt(gcm(t), key, bytes(t.data)))); }
  catch { return null; }
}
const store = (mode, action) => new Promise((resolve, reject) => {
  const db = indexedDB.open('editor', 1);
  db.onupgradeneeded = () => db.result.createObjectStore('login');
  db.onerror = () => reject(db.error);
  db.onsuccess = () => {
    const t = db.result.transaction('login', mode);
    const r = action(t.objectStore('login'));
    t.oncomplete = () => { db.result.close(); resolve(r.result); };
    t.onabort = () => { db.result.close(); reject(t.error); };
  };
});
export const rememberKey = (key) => store('readwrite', (s) => s.put({ key, until: Date.now() + 30 * 24 * 60 * 60 * 1000 }, 'access')).catch(() => {});
export const forgetKey = () => store('readwrite', (s) => s.delete('access')).catch(() => {});
export async function rememberedKey() {
  const m = await store('readonly', (s) => s.get('access')).catch(() => null);
  if (!m) return null;
  if (m.until > Date.now()) return m.key;
  await forgetKey();
  return null;
}
