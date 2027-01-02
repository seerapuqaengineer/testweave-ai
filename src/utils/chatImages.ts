/** Pictures the tester adds to a chat message: made small enough to send, whatever the size of the original. */
export const MAX_CHAT_IMAGES = 4;
/** Four of these fit in one request to the server */
const MAX_LENGTH = 1_000_000;
const MAX_SIDE = 1_600;

export const imageFilesOf = (data: DataTransfer | null): File[] => [...(data?.files ?? [])].filter((f) => f.type.startsWith('image/'));

/** The picture as a JPEG data URL. Text in a screenshot stays readable. */
export async function prepareChatImage(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode().catch(() => { throw new Error(`${file.name || 'This picture'} can't be opened. Use a PNG, JPG, WebP or GIF.`); });
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d')!;
    for (let side = MAX_SIDE; ; side *= 0.75) {
      const scale = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight));
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      // JPEG has no transparency: without this, see-through parts turn black
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const out = canvas.toDataURL('image/jpeg', 0.85);
      if (out.length <= MAX_LENGTH || side < 400) return out;
    }
  } finally {
    URL.revokeObjectURL(url);
  }
}
