// Lets a button elsewhere open Settings on a given page.

let wanted: string | null = null;
let addProviderWanted = false;
const listeners = new Set<(page: string) => void>();

export function requestSettingsPage(page: string): void {
  wanted = page;
  listeners.forEach((f) => f(page));
}

/** The page asked for before Settings was on screen; read once. */
export function takeSettingsPage(): string | null {
  const page = wanted;
  wanted = null;
  return page;
}

export function onSettingsPage(listener: (page: string) => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Open Settings → Agent with the form for a custom provider already expanded. */
export function requestAddProvider(): void {
  addProviderWanted = true;
  requestSettingsPage("agent");
}

/** Read once: the add-provider form was requested from outside Settings. */
export function takeAddProviderRequest(): boolean {
  const value = addProviderWanted;
  addProviderWanted = false;
  return value;
}
