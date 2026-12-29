// localStorage that keeps working, for this tab only, when storage is blocked.

const memory = new Map();

export function read(key) {
  try {
    return window.localStorage.getItem(key) ?? memory.get(key) ?? null;
  } catch {
    return memory.get(key) ?? null;
  }
}

export function write(key, value) {
  memory.set(key, value);
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Private mode or a full disk: the in-memory copy above still works.
  }
}
