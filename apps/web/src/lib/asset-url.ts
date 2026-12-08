/**
 * Same-origin URL of a deck asset. Slider serves assets globally by UUID; here assets are files
 * under `decks/<slug>/assets/`, so the URL needs the open deck's slug. The editor sets it once
 * per deck (one deck is open per page); refs may be UUIDs or relative paths like `img/a.png`.
 */
let currentDeck = "";

export function setAssetDeck(slug: string): void {
	currentDeck = slug;
}

export function assetUrlFor(deck: string, assetId: string): string {
	const path = assetId.split("/").map(encodeURIComponent).join("/");
	return `/api/decks/${encodeURIComponent(deck)}/assets/${path}`;
}

export const assetUrl = (assetId: string): string => assetUrlFor(currentDeck, assetId);
