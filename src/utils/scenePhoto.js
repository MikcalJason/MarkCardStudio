import { loadImageSource } from "./sceneMockup.js";

// Scene photos are user files of unknown size. They are normalised once on
// import to a bounded JPEG: the compositor warps the card into the photo, so a
// 40 MP phone shot would otherwise cost hundreds of MB of intermediate canvas
// for no visible gain at the 2048–2880 px scene page.
const SCENE_PHOTO_MAX_LONG_SIDE = 2048;
const SCENE_PHOTO_JPEG_QUALITY = 0.9;

export async function prepareScenePhoto(dataUrl) {
  if (!dataUrl) throw new Error("No scene photo selected");
  const image = await loadImageSource(dataUrl);
  const sourceWidth = image.naturalWidth || image.width || 0;
  const sourceHeight = image.naturalHeight || image.height || 0;
  if (!sourceWidth || !sourceHeight) throw new Error("The scene photo has no pixels");

  const scale = Math.min(1, SCENE_PHOTO_MAX_LONG_SIDE / Math.max(sourceWidth, sourceHeight));
  const width = Math.max(2, Math.round(sourceWidth * scale));
  const height = Math.max(2, Math.round(sourceHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  // JPEG has no alpha channel: flatten a transparent PNG onto white instead of
  // letting the encoder paint the transparent areas black.
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, width, height);
  context.drawImage(image, 0, 0, width, height);

  const blob = await new Promise((resolve) => {
    canvas.toBlob(resolve, "image/jpeg", SCENE_PHOTO_JPEG_QUALITY);
  });
  if (!blob || !blob.size) throw new Error("Failed to encode the scene photo");
  return { blob, width, height, sourceWidth, sourceHeight };
}

// A new scene has no calibrated corners, so start with a centred 3:4 card whose
// pixel aspect matches the card. The scene defaults of the shipped photos were
// measured by hand; this only has to be a sane starting frame the user can drag.
export function defaultSceneQuad(imageWidth, imageHeight) {
  const aspect = (Number(imageWidth) || 1) / (Number(imageHeight) || 1);
  let widthFraction = 0.62;
  let heightFraction = widthFraction * aspect * (4 / 3);
  const maxHeightFraction = 0.8;
  if (heightFraction > maxHeightFraction) {
    heightFraction = maxHeightFraction;
    widthFraction = heightFraction * (1 / aspect) * 0.75;
  }
  const left = 0.5 - widthFraction / 2;
  const top = 0.5 - heightFraction / 2;
  return {
    tl: [left, top],
    tr: [left + widthFraction, top],
    br: [left + widthFraction, top + heightFraction],
    bl: [left, top + heightFraction],
  };
}
