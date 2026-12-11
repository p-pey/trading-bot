type Intersects = (low: number, high: number, zoneLow: number, zoneHigh: number) => number;

// Binary equivalent of rtm-zone.wat. The sections are header, signature, function, export and body.
const bytes = Uint8Array.of(
  0x00,
  0x61,
  0x73,
  0x6d,
  0x01,
  0x00,
  0x00,
  0x00,
  0x01,
  0x09,
  0x01,
  0x60,
  0x04,
  0x7c,
  0x7c,
  0x7c,
  0x7c,
  0x01,
  0x7f,
  0x03,
  0x02,
  0x01,
  0x00,
  0x07,
  0x0e,
  0x01,
  0x0a,
  0x69,
  0x6e,
  0x74,
  0x65,
  0x72,
  0x73,
  0x65,
  0x63,
  0x74,
  0x73,
  0x00,
  0x00,
  0x0a,
  0x0f,
  0x01,
  0x0d,
  0x00,
  0x20,
  0x00,
  0x20,
  0x03,
  0x65,
  0x20,
  0x01,
  0x20,
  0x02,
  0x66,
  0x71,
  0x0b,
);

function loadIntersects() {
  try {
    return new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports.intersects as Intersects;
  } catch {
    return undefined;
  }
}

const intersects = loadIntersects();
export const usesWasmZones = Boolean(intersects);

export function intersectsZone(low: number, high: number, zoneLow: number, zoneHigh: number) {
  return intersects
    ? Boolean(intersects(low, high, zoneLow, zoneHigh))
    : low <= zoneHigh && high >= zoneLow;
}
