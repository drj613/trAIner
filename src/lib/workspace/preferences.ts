// Optional UI preferences only. Workouts and profile data use IndexedDB.
export function readPreference(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writePreference(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Keep the in-memory setting when the browser blocks storage or it is full.
  }
}
