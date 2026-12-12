// Shop detail images are uploaded as a few tall pictures, so a grid sheet is
// built from the card's own ratio: two columns keep a 3:4 card readable, three
// columns trade tile size for a shorter page. Ids are stable because they land
// in the exported file name (`markcard-grid-3x3.png`).
export const GRID_PRESETS = [
  { id: "6", columns: 2, rows: 3 },
  { id: "9", columns: 3, rows: 3 },
  { id: "12", columns: 3, rows: 4 },
];

// Fixed-width sheets exist so a shop listing gets one predictable upload size
// instead of a 3000 px wide tile sheet. "card" follows the platform canvas width,
// so a 1523×2048 card exports a 1523-ish wide sheet; 0 means "full size" (one
// card pixel per card pixel); the numbers are the finished sheet width in px.
export const GRID_OUTPUT_WIDTHS = ["card", 0, 750, 1080, 1440];

// Wide enough to read as a printed photo border between tiles, not just a gap.
const GUTTER_RATIO = 0.05;

export function findGridPreset(id) {
  return GRID_PRESETS.find((preset) => preset.id === String(id)) || GRID_PRESETS[1];
}

/**
 * A gutter scales with the card's short side so a portrait and a square canvas
 * get the same optical spacing. Seamless tiles share edges, which is what a
 * 小红书 九宫格 wants when the cards are meant to read as one picture.
 *
 * A positive `outputWidth` — or "card", which means the platform canvas width —
 * scales every tile down so the finished sheet matches that width; the page is
 * then rendered at the tile size, so the shrink costs no extra resampling. A
 * tile is never upscaled past the platform canvas.
 */
export function gridMetrics(
  { columns, rows },
  cardWidth,
  cardHeight,
  gapStyle,
  outputWidth = 0,
) {
  const isCardWidth = outputWidth === "card";
  const target = isCardWidth ? cardWidth : Number(outputWidth) || 0;
  let tileWidth = cardWidth;
  let tileHeight = cardHeight;

  if (target > 0) {
    const span = gapStyle === "seamless"
      ? columns
      : columns + GUTTER_RATIO * (columns + 1);
    const fitted = Math.floor(target / span);
    tileWidth = Math.max(1, Math.min(cardWidth, fitted));
    tileHeight = Math.max(1, Math.round(tileWidth * (cardHeight / cardWidth)));
  }

  const gap = gapStyle === "seamless"
    ? 0
    : Math.max(4, Math.round(Math.min(tileWidth, tileHeight) * GUTTER_RATIO));
  const contentWidth = columns * tileWidth + (columns - 1) * gap;
  const contentHeight = rows * tileHeight + (rows - 1) * gap;

  // "Single page" pins the sheet to the card's own width and height. The pixels
  // left over by fitting the tile go into the outer margins, which is the only
  // way a gutted 3×3 sheet can land on the card size exactly (e.g. 1523×2048)
  // instead of a few pixels short on the height.
  const spareWidth = isCardWidth ? Math.max(0, cardWidth - contentWidth) : 0;
  const spareHeight = isCardWidth ? Math.max(0, cardHeight - contentHeight) : 0;
  const marginLeft = spareWidth > 0 ? Math.floor(spareWidth / 2) : gap;
  const marginRight = spareWidth > 0 ? spareWidth - marginLeft : gap;
  const marginTop = spareHeight > 0 ? Math.floor(spareHeight / 2) : gap;
  const marginBottom = spareHeight > 0 ? spareHeight - marginTop : gap;

  return {
    columns,
    rows,
    cardWidth: tileWidth,
    cardHeight: tileHeight,
    gap,
    marginLeft,
    marginRight,
    marginTop,
    marginBottom,
    scaled: tileWidth !== cardWidth,
    width: marginLeft + contentWidth + marginRight,
    height: marginTop + contentHeight + marginBottom,
  };
}

export function chunkList(list, size) {
  const chunks = [];
  for (let index = 0; index < list.length; index += size) {
    chunks.push(list.slice(index, index + size));
  }
  return chunks;
}

/** How many cells of the last sheet stay blank, so the UI can say so up front. */
export function blankCellsFor(pageCount, slotCount) {
  const total = Number(pageCount) || 0;
  if (total <= 0) return 0;
  const remainder = total % slotCount;
  if (total < slotCount) return slotCount - total;
  return remainder === 0 ? 0 : slotCount - remainder;
}
