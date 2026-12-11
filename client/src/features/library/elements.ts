export function requireElement<T extends HTMLElement = HTMLElement>(
  root: ParentNode,
  selector: string,
): T {
  const element = root.querySelector<T>(selector);
  if (!element) throw new Error(`Missing Files element: ${selector}`);
  return element;
}
interface LibraryElements {
  "#access-password": HTMLInputElement;
  "#access-password-wrap": HTMLElement;
  "#active-filters": HTMLElement;
  "#bulk-add-collection": HTMLButtonElement;
  "#bulk-bar": HTMLElement;
  "#bulk-clear": HTMLButtonElement;
  "#bulk-collection": HTMLSelectElement;
  "#bulk-count": HTMLElement;
  "#bulk-delete": HTMLButtonElement;
  "#bulk-expiry": HTMLSelectElement;
  "#bulk-set-expiry": HTMLButtonElement;
  "#bundle-form": HTMLFormElement;
  "#bundle-list": HTMLElement;
  "#bundle-name": HTMLInputElement;
  "#bundle-name-wrap": HTMLElement;
  "#cancel-button": HTMLButtonElement;
  "#collections": HTMLElement;
  "#drop-zone": HTMLElement;
  "#expiry": HTMLSelectElement;
  "#file": HTMLInputElement;
  "#file-list": HTMLElement;
  "#file-options": HTMLDetailsElement;
  "#keep-location": HTMLInputElement;
  "#library": HTMLElement;
  "#library-app": HTMLElement;
  "#library-count": HTMLElement;
  "#library-filters": HTMLDetailsElement;
  "#library-filters summary": HTMLElement;
  "#library-search": HTMLInputElement;
  "#library-sort": HTMLSelectElement;
  "#library-type": HTMLSelectElement;
  "#library-visibility": HTMLSelectElement;
  "#links": HTMLElement;
  "#load-more": HTMLButtonElement;
  "#multi-choice": HTMLElement;
  "#multi-mode": HTMLSelectElement;
  "#new-bundle-name": HTMLInputElement;
  "#progress": HTMLElement;
  "#progress span": HTMLElement;
  "#qr-close": HTMLButtonElement;
  "#qr-copy": HTMLButtonElement;
  "#qr-dialog": HTMLDialogElement;
  "#qr-download": HTMLAnchorElement;
  "#qr-image": HTMLImageElement;
  "#qr-name": HTMLElement;
  "#qr-title": HTMLElement;
  "#qr-url": HTMLAnchorElement;
  "#refresh": HTMLButtonElement;
  "#result": HTMLElement;
  "#selection": HTMLElement;
  "#selection-count": HTMLElement;
  "#selection-grid": HTMLElement;
  "#selection-total": HTMLElement;
  "#short-expiry": HTMLSelectElement;
  "#short-form": HTMLFormElement;
  "#short-list": HTMLElement;
  "#short-slug": HTMLInputElement;
  "#short-status": HTMLElement;
  "#short-target": HTMLInputElement;
  "#storage-text": HTMLElement;
  "#storage-warning": HTMLElement;
  "#toast": HTMLElement;
  "#toggle-selection": HTMLButtonElement;
  "#transcode": HTMLInputElement;
  "#transcode-option": HTMLElement;
  "#upload": HTMLElement;
  "#upload-button": HTMLButtonElement;
  "#upload-limit": HTMLElement;
  "#upload-status": HTMLElement;
  "#visibility": HTMLSelectElement;
}
export const bindLibraryElements =
  (root: HTMLElement) =>
  <S extends keyof LibraryElements>(selector: S): LibraryElements[S] =>
    requireElement<LibraryElements[S]>(root, selector);
