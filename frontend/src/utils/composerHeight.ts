/** Three rows of body2 text plus the field's padding. */
export const COMPOSER_MIN_HEIGHT = 84;
/** The composer may take this share of the pane. */
export const COMPOSER_MAX_SHARE = 0.7;

export function clampComposerHeight(height: number, paneHeight: number): number {
  const max = Math.max(COMPOSER_MIN_HEIGHT, paneHeight * COMPOSER_MAX_SHARE);
  return Math.min(max, Math.max(COMPOSER_MIN_HEIGHT, height));
}
