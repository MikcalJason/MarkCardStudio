// Per-page canvas sizing. The "原图尺寸" platform keeps every gallery page at
// its own photo's pixel size instead of the shared platform canvas, so a card
// exported from the gallery is a 1:1 copy of the source picture. Pages without
// a known source size (cover designs, Markdown pages) keep the platform canvas.

// Same cap as the custom canvas fields (SettingsPlatforms / useStudioDocument):
// a 48MP photo would otherwise ask the renderer for a canvas no WebView encodes.
const MAX_ORIGINAL_SIDE = 3840;

export function isOriginalSizePlatform(platform) {
  return Boolean(platform?.original);
}

/** The source photo's pixel size, scaled down to the canvas cap. */
export function originalPageSize(page) {
  const width = Number(page?.gallery?.sourceWidth) || 0;
  const height = Number(page?.gallery?.sourceHeight) || 0;
  if (width < 1 || height < 1) return null;
  const longest = Math.max(width, height);
  const factor = longest > MAX_ORIGINAL_SIDE ? MAX_ORIGINAL_SIDE / longest : 1;
  return {
    width: Math.max(1, Math.round(width * factor)),
    height: Math.max(1, Math.round(height * factor)),
  };
}

/**
 * The canvas one page renders at. Only the gallery "原图尺寸" preset changes it;
 * everything else (theme cards, covers, Markdown pages) is the platform canvas.
 */
export function resolvePagePlatform(platform, page) {
  if (!isOriginalSizePlatform(platform)) return platform;
  // A scene page is a generated composite, not the photo itself: it was built
  // for the platform canvas, so it keeps that shape.
  if (page?.gallery?.sceneBackdrop) return platform;
  const size = originalPageSize(page);
  if (!size) return platform;
  return {
    ...platform,
    width: size.width,
    height: size.height,
    size: `${size.width} x ${size.height}`,
    ratio: `${size.width}:${size.height}`,
  };
}
