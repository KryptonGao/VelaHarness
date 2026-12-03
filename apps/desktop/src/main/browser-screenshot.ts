import { BrowserCdpError } from './browser-cdp-error';
import { checkArgCount, checkOptions } from './browser-mouse';

type Rect = { x: number; y: number; width: number; height: number };
type Send = (method: string, params?: Record<string, unknown>) => Promise<any>;
const maxPixels = 16_777_216;
const maxSide = 16_384;
const invalid = (message: string) => new BrowserCdpError('INVALID_ARGUMENT', message);

function finiteRect(value: unknown): value is Rect {
  if (!value || typeof value !== 'object') return false;
  const rect = value as Rect;
  return [rect.x, rect.y, rect.width, rect.height].every(Number.isFinite) && rect.width > 0 && rect.height > 0;
}

export function pngScreenshot(data: string) {
  if (typeof data !== 'string') throw new BrowserCdpError('INVALID_SCREENSHOT', 'CDP returned no PNG');
  if (data.length > 8 * 1024 * 1024) throw new BrowserCdpError('SCREENSHOT_TOO_LARGE', 'PNG exceeds the image output budget; capture a smaller clip');
  const header = Buffer.from(data.slice(0, 32), 'base64');
  if (header.length < 24 || header.toString('hex', 0, 8) !== '89504e470d0a1a0a') throw new BrowserCdpError('INVALID_SCREENSHOT', 'CDP returned invalid PNG');
  return { data, mimeType: 'image/png' as const, width: header.readUInt32BE(16), height: header.readUInt32BE(20) };
}

async function captureRect(rect: Rect, visual: { clientWidth: number; clientHeight: number; zoom?: number }, ratio: number, send: Send) {
  const zoom = visual?.zoom ?? 1;
  if (![ratio, zoom, visual?.clientWidth, visual?.clientHeight].every(value => Number.isFinite(value) && value > 0)) throw new BrowserCdpError('INVALID_SCREENSHOT', 'Viewport scale or dimensions are unavailable');
  const scale = ratio / zoom;
  const left = Math.round(rect.x * zoom), top = Math.round(rect.y * zoom);
  const dipWidth = Math.max(1, Math.round(rect.width * zoom)), dipHeight = Math.max(1, Math.round(rect.height * zoom));
  const width = Math.max(1, Math.round(dipWidth * scale)), height = Math.max(1, Math.round(dipHeight * scale));
  if (width > maxSide || height > maxSide || width * height > maxPixels) throw new BrowserCdpError('SCREENSHOT_TOO_LARGE', 'Capture a smaller clip (maximum 16,384 pixels per side and 16,777,216 pixels total)');
  const tileSpan = (css: number, total: number) => {
    const dip = Math.max(1, Math.floor(css * zoom));
    return total <= dip ? total : dip < 8 ? dip : dip - dip % 8;
  };
  const tileWidth = tileSpan(visual.clientWidth, dipWidth), tileHeight = tileSpan(visual.clientHeight, dipHeight);
  const count = Math.ceil(dipWidth / tileWidth) * Math.ceil(dipHeight / tileHeight);
  if (count > 128) throw new BrowserCdpError('SCREENSHOT_TOO_LARGE', 'Capture a smaller clip or enlarge the viewport (128 tiles maximum)');
  const capture = async (x: number, y: number, width: number, height: number) => pngScreenshot((await send('Page.captureScreenshot', {
    format: 'png', fromSurface: true, captureBeyondViewport: true, clip: { x: left + x, y: top + y, width, height, scale: 1 },
  })).data);
  if (count === 1) return capture(0, 0, dipWidth, dipHeight);
  const { nativeImage } = await import('electron');
  const bitmap = Buffer.alloc(width * height * 4);
  for (let y = 0; y < dipHeight; y += tileHeight) {
    const bottom = Math.min(dipHeight, y + tileHeight), pixelY = Math.round(y * scale);
    for (let x = 0; x < dipWidth; x += tileWidth) {
      const right = Math.min(dipWidth, x + tileWidth), pixelX = Math.round(x * scale);
      const tile = await capture(x, y, right - x, bottom - y);
      const cols = Math.round(right * scale) - pixelX, rows = Math.round(bottom * scale) - pixelY;
      if (tile.width !== cols || tile.height !== rows) throw new BrowserCdpError('INVALID_SCREENSHOT', 'Screenshot tile dimensions changed during capture');
      const pixels = nativeImage.createFromBuffer(Buffer.from(tile.data, 'base64')).toBitmap();
      if (pixels.length !== cols * rows * 4) throw new BrowserCdpError('INVALID_SCREENSHOT', 'Could not decode screenshot tile');
      for (let row = 0; row < rows; row++) pixels.copy(bitmap, ((pixelY + row) * width + pixelX) * 4, row * cols * 4, (row + 1) * cols * 4);
    }
  }
  return pngScreenshot(nativeImage.createFromBitmap(bitmap, { width, height }).toPNG().toString('base64'));
}

export async function captureScreenshot(args: unknown[], frameId: string | undefined, send: Send, pixelRatio: () => Promise<number>) {
  checkArgCount(args, 1, 'screenshot');
  const options = checkOptions(args[0], ['fullPage', 'clip'], 'screenshot');
  if (options.fullPage !== undefined && typeof options.fullPage !== 'boolean') throw invalid('fullPage must be a boolean');
  if (options.clip !== undefined || options.fullPage) {
    if (frameId !== undefined) throw invalid('Screenshot clip and fullPage apply only to a top-level tab');
    if (options.fullPage && options.clip !== undefined) throw invalid('Choose either clip or fullPage, not both');
    const requested = options.clip;
    if (requested !== undefined) {
      checkOptions(requested, ['x', 'y', 'width', 'height'], 'screenshot clip');
      if (!finiteRect(requested)) throw invalid('clip requires finite document CSS coordinates and positive width and height');
    }
    const { cssContentSize: content, cssVisualViewport } = await send('Page.getLayoutMetrics');
    if (!finiteRect(content)) throw new BrowserCdpError('INVALID_SCREENSHOT', 'Document dimensions are unavailable');
    const clip = requested ?? content;
    if (clip.x < content.x || clip.y < content.y || clip.x + clip.width > content.x + content.width || clip.y + clip.height > content.y + content.height) throw invalid('The screenshot clip is outside the document');
    return captureRect(clip, cssVisualViewport, await pixelRatio(), send);
  }
  return pngScreenshot((await send('Page.captureScreenshot', { format: 'png', fromSurface: true })).data);
}
