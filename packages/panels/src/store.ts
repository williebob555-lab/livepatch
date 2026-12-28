/* What this computer remembers about the panels. The core never hears of it. */

/** The value under a name, or `usual` when there is none or it is not what it should be. */
export function recall<T>(name: string, usual: T, accepts: (value: unknown) => boolean): T {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(`livepatch.${name}`) ?? 'null');
    return value !== null && accepts(value) ? (value as T) : usual;
  } catch {
    return usual;
  }
}
export function keep(name: string, value: unknown): void {
  try {
    localStorage.setItem(`livepatch.${name}`, JSON.stringify(value));
  } catch {
    // It is then as at first the next time.
  }
}
