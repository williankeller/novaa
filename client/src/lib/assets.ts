/** Where a file served by the app lives (works on the page and inside workers). */
export const assetUrl = (path: string): string =>
  new URL(`${import.meta.env.BASE_URL}${path}`, self.location.href).href;
