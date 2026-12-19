/**
 * Simuliert die Tauri-IPC-Schnittstelle, die `@tauri-apps/api` v2 im Browser erwartet.
 * Wird über `page.addInitScript` vor der App injiziert. Befehle und Ereignisse folgen dem
 * Vertrag aus `src-tauri/src/commands.rs` und `src-tauri/src/clipboard.rs`.
 *
 * Testhilfen auf `window`:
 * - `__toolyCalls`: protokollierte Befehle mit Argumenten
 * - `__toolyEmit(event, payload)`: sendet ein Backend-Ereignis an die App
 * - `__toolyAddEntry(text, pinned?)`: legt einen Verlaufseintrag an und meldet ihn
 */
export function tauriMockScript(initial) {
  // Diese Funktion läuft im Browser. Sie darf nur ihre Argumente und globale Objekte verwenden.
  const init = (seed) => {
    window.isTauri = true;
    const calls = [];
    window.__toolyCalls = calls;
    const callbacks = new Map();
    const listeners = new Map();
    let nextCallbackId = 1;
    const entries = seed.entries.map((e) => ({ ...e }));
    let nextEntryId = Math.max(0, ...entries.map((e) => e.id)) + 1;
    let settings = structuredClone(seed.settings);
    const status = structuredClone(seed.status);
    const clone = (v) => structuredClone(v);

    const emit = (event, payload) => {
      for (const id of listeners.get(event) ?? []) {
        const cb = callbacks.get(id);
        if (cb) cb({ event, id: 0, payload });
      }
    };
    window.__toolyEmit = emit;
    window.__toolyAddEntry = (text, pinned = false) => {
      entries.unshift({ id: nextEntryId++, text, hash: `h${nextEntryId}`, createdAt: Date.now(), pinned });
      emit('tooly://history-changed', null);
    };

    const fail = (msg) => {
      throw msg;
    };
    const handlers = {
      get_snapshot: () => ({ settings: clone(settings), entries: clone(entries), status: clone(status) }),
      list_entries: () => clone(entries),
      get_status: () => clone(status),
      copy_text: ({ text }) => {
        calls.push({ cmd: 'copy_text', text });
        return null;
      },
      copy_entry: ({ id }) => {
        calls.push({ cmd: 'copy_entry', id });
        return null;
      },
      delete_entry: ({ id }) => {
        const i = entries.findIndex((e) => e.id === id);
        if (i < 0) fail('Eintrag nicht gefunden');
        entries.splice(i, 1);
        calls.push({ cmd: 'delete_entry', id });
        emit('tooly://history-changed', null);
        return null;
      },
      set_pinned: ({ id, pinned }) => {
        const e = entries.find((x) => x.id === id);
        if (!e) fail('Eintrag nicht gefunden');
        e.pinned = pinned;
        calls.push({ cmd: 'set_pinned', id, pinned });
        emit('tooly://history-changed', null);
        return null;
      },
      clear_history: () => {
        for (let i = entries.length - 1; i >= 0; i--) if (!entries[i].pinned) entries.splice(i, 1);
        calls.push({ cmd: 'clear_history' });
        emit('tooly://history-changed', null);
        return null;
      },
      update_settings: ({ settings: next }) => {
        const badRule = next.rules.find((r) => r.pattern.includes('('));
        if (badRule) fail(`Regel "${badRule.name}": ungültiges Muster`);
        calls.push({ cmd: 'update_settings', settings: clone(next) });
        settings = clone(next);
        status.watching = next.watchingEnabled;
        emit('tooly://status', clone(status));
        return clone(settings);
      },
    };

    window.__TAURI_INTERNALS__ = {
      invoke: async (cmd, args = {}) => {
        if (cmd === 'plugin:event|listen') {
          const set = listeners.get(args.event) ?? new Set();
          set.add(args.handler);
          listeners.set(args.event, set);
          return args.handler;
        }
        if (cmd === 'plugin:event|unlisten') return null;
        const handler = handlers[cmd];
        if (!handler) fail(`Unbekannter Befehl: ${cmd}`);
        return handler(args);
      },
      transformCallback: (cb) => {
        const id = nextCallbackId++;
        callbacks.set(id, cb);
        return id;
      },
      unregisterCallback: (id) => callbacks.delete(id),
      convertFileSrc: (p) => p,
    };
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
  };
  return { fn: init, arg: initial };
}

/** Ausgangsdaten für Tests: zwei Verlaufseinträge, Überwachung aktiv, eine bestehende Regel. */
export function defaultSeed() {
  return {
    entries: [
      { id: 1, text: 'erster Clip aus dem Browser', hash: 'h1', createdAt: 1_797_000_000_000, pinned: false },
      { id: 2, text: 'angeheftete Notiz', hash: 'h2', createdAt: 1_797_000_100_000, pinned: true },
    ],
    settings: {
      watchingEnabled: true,
      pollIntervalMs: 400,
      maxEntries: 200,
      maxEntryBytes: 1_048_576,
      shortcutTrigger: 'CTRL+ALT+V',
      rules: [{ id: 'tok', name: 'API-Token', enabled: true, pattern: '^sk-[A-Za-z0-9]{8,}$' }],
    },
    status: {
      watching: true,
      backend: 'wayland (ext-data-control-v1, Fallback wlr-data-control)',
      lastError: null,
      shortcutBound: true,
      shortcutTriggerDescription: 'Ctrl+Alt+V',
      shortcutError: null,
    },
  };
}
