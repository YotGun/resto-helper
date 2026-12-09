/**
 * Compresses & center-crops a user-selected image into a small square thumbnail data URL
 * (256x256 JPEG/WebP ~12-25 KB) suitable for instant loading and D1 storage.
 */
export async function compressDrinkImage(file: File, targetSize = 256): Promise<string> {
  const bitmapUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Could not read image file."));
      el.src = bitmapUrl;
    });

    const canvas = document.createElement("canvas");
    canvas.width = targetSize;
    canvas.height = targetSize;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas unsupported");

    // Fill crisp neutral background in case PNG has transparency
    ctx.fillStyle = "#18181b";
    ctx.fillRect(0, 0, targetSize, targetSize);

    // Center-crop square
    const side = Math.min(img.naturalWidth, img.naturalHeight);
    const sx = (img.naturalWidth - side) / 2;
    const sy = (img.naturalHeight - side) / 2;

    ctx.drawImage(img, sx, sy, side, side, 0, 0, targetSize, targetSize);

    // Try WebP first (smaller & sharper), fallback to JPEG
    const webp = canvas.toDataURL("image/webp", 0.8);
    if (webp.startsWith("data:image/webp") && webp.length < 180_000) {
      return webp;
    }
    return canvas.toDataURL("image/jpeg", 0.82);
  } finally {
    URL.revokeObjectURL(bitmapUrl);
  }
}
