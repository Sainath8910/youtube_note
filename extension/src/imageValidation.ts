const SUPPORTED_IMAGE_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/bmp",
]);
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_IMAGE_PIXELS = 40_000_000;
const MAX_IMAGE_DIMENSION = 10_000;

function byteStringSize(value: string): number {
  return value.length;
}

function readUnsigned16BigEndian(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] << 8) | bytes[offset + 1];
}

function readUnsigned32BigEndian(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] << 24) >>> 0) +
    (bytes[offset + 1] << 16) +
    (bytes[offset + 2] << 8) +
    bytes[offset + 3]
  );
}

function readUnsigned32LittleEndian(bytes: Uint8Array, offset: number): number {
  return (
    bytes[offset] +
    (bytes[offset + 1] << 8) +
    (bytes[offset + 2] << 16) +
    ((bytes[offset + 3] << 24) >>> 0)
  );
}

function jpegDimensions(bytes: Uint8Array): [number, number] | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 9 < bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset++;
      continue;
    }
    while (offset < bytes.length && bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    if (marker >= 0xc0 && marker <= 0xc3 || marker >= 0xc5 && marker <= 0xc7 || marker >= 0xc9 && marker <= 0xcb || marker >= 0xcd && marker <= 0xcf) {
      if (offset + 7 >= bytes.length) return null;
      const height = readUnsigned16BigEndian(bytes, offset + 3);
      const width = readUnsigned16BigEndian(bytes, offset + 5);
      return width > 0 && height > 0 ? [width, height] : null;
    }
    if (marker === 0xda || marker === 0xd9) break;
    if (offset + 2 >= bytes.length) return null;
    const length = readUnsigned16BigEndian(bytes, offset);
    if (length < 2) return null;
    offset += length;
  }
  return null;
}

function imageDimensions(bytes: Uint8Array, mime: string): [number, number] | null {
  if (mime === "image/png") {
    if (bytes.length < 24 || bytes[0] !== 0x89 || String.fromCharCode(...bytes.slice(1, 4)) !== "PNG") return null;
    return [
      readUnsigned32BigEndian(bytes, 16),
      readUnsigned32BigEndian(bytes, 20),
    ];
  }
  if (mime === "image/jpeg") return jpegDimensions(bytes);
  if (mime === "image/gif") {
    if (bytes.length < 10 || String.fromCharCode(...bytes.slice(0, 6)) !== "GIF87a" && String.fromCharCode(...bytes.slice(0, 6)) !== "GIF89a") return null;
    return [readUnsigned16BigEndian(bytes, 6), readUnsigned16BigEndian(bytes, 8)];
  }
  if (mime === "image/bmp") {
    if (bytes.length < 26 || bytes[0] !== 0x42 || bytes[1] !== 0x4d) return null;
    return [Math.abs(readUnsigned32LittleEndian(bytes, 18)), Math.abs(readUnsigned32LittleEndian(bytes, 22))];
  }
  if (mime === "image/webp") {
    if (bytes.length < 30 || String.fromCharCode(...bytes.slice(0, 4)) !== "RIFF" || String.fromCharCode(...bytes.slice(8, 12)) !== "WEBP") return null;
    if (String.fromCharCode(...bytes.slice(12, 16)) === "VP8 ") {
      return [
        readUnsigned16LittleEndianSafe(bytes, 26) & 0x3fff,
        readUnsigned16LittleEndianSafe(bytes, 28) & 0x3fff,
      ];
    }
    if (String.fromCharCode(...bytes.slice(12, 16)) === "VP8L" && bytes[20] === 0x2f) {
      const b1 = bytes[21];
      const b2 = bytes[22];
      const b3 = bytes[23];
      const b4 = bytes[24];
      const width = 1 + (((b2 & 0x3f) << 8) | b1);
      const height = 1 + (((b4 & 0xf) << 10) | (b3 << 2) | ((b2 & 0xc0) >> 6));
      return [width, height];
    }
  }
  return null;
}

function readUnsigned16LittleEndianSafe(bytes: Uint8Array, offset: number): number {
  return bytes[offset] | (bytes[offset + 1] << 8);
}

export function safeExternalImageUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 2048) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (url.username || url.password) return null;
    return url.toString();
  } catch {
    return null;
  }
}

export function validateImageValue(value: unknown): string | null {
  if (typeof value !== "string" || value.length === 0) return null;
  if (!value.startsWith("data:")) return safeExternalImageUrl(value);

  const match = /^data:(image\/(?:png|jpe?g|gif|webp|bmp));base64,([A-Za-z0-9+/]*={0,2})$/i.exec(value);
  if (!match || !SUPPORTED_IMAGE_MIME_TYPES.has(match[1].toLowerCase().replace("image/jpg", "image/jpeg"))) {
    return null;
  }
  const encoded = match[2];
  if (encoded.length % 4 !== 0) return null;
  try {
    const binary = atob(encoded);
    if (binary.length > MAX_IMAGE_BYTES || binary.length !== byteStringSize(binary)) return null;
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    const mime = match[1].toLowerCase().replace("image/jpg", "image/jpeg");
    const signatures: Record<string, (data: Uint8Array) => boolean> = {
      "image/png": (data) => data.length >= 8 && data[0] === 0x89 && String.fromCharCode(...data.slice(1, 4)) === "PNG",
      "image/jpeg": (data) => data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff,
      "image/gif": (data) => data.length >= 6 && (String.fromCharCode(...data.slice(0, 6)) === "GIF87a" || String.fromCharCode(...data.slice(0, 6)) === "GIF89a"),
      "image/bmp": (data) => data.length >= 2 && data[0] === 0x42 && data[1] === 0x4d,
      "image/webp": (data) => data.length >= 12 && String.fromCharCode(...data.slice(0, 4)) === "RIFF" && String.fromCharCode(...data.slice(8, 12)) === "WEBP",
    };
    if (!signatures[mime]?.(bytes)) return null;
    const dimensions = imageDimensions(bytes, mime);
    if (!dimensions) return null;
    const [width, height] = dimensions;
    if (width < 1 || height < 1 || width > MAX_IMAGE_DIMENSION || height > MAX_IMAGE_DIMENSION || width * height > MAX_IMAGE_PIXELS) return null;
    return value;
  } catch {
    return null;
  }
}
