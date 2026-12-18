// Runs in the extension's own (isolated) world on the bank's pages. The page
// script can't reach extension storage, so it asks here by message. Extension
// storage is the same on every address of the bank's site, so contacts are too.
(() => {
  'use strict';

  const KEY = 'contacts';
  const MAX_SIZE = 200000; // characters of JSON

  window.addEventListener('message', async (event) => {
    const data = event.data;
    if (event.source !== window || event.origin !== location.origin || data?.jibBridge !== 'request') return;
    const reply = (fields) => window.postMessage({ jibBridge: 'reply', id: data.id, ...fields }, location.origin);
    try {
      if (data.op === 'get') {
        reply({ ok: true, value: (await chrome.storage.local.get(KEY))[KEY] ?? [] });
      } else if (data.op === 'set' && Array.isArray(data.value) && JSON.stringify(data.value).length < MAX_SIZE) {
        await chrome.storage.local.set({ [KEY]: data.value });
        reply({ ok: true });
      } else {
        reply({ ok: false, error: 'Unsupported request' });
      }
    } catch (error) {
      reply({ ok: false, error: String(error) });
    }
  });
})();
