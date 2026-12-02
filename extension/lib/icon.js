/**
 * The toolbar icon, drawn at runtime: with a proxy in use the whole tile takes that proxy's
 * color and the arches turn dark, so the state reads at a glance even at 16 px. Without one,
 * it is the plain slate icon with a grey inner arch. Geometry matches icons/icon.svg.
 */

const SLATE = '#24292f';
const LIGHT = '#e6edf3';
const GREY = '#6e7781';
const SIZES = /** @type {const} */ ([16, 32]);
const OUTER_ARCH = 'M28 100V64a36 36 0 0 1 72 0v36';
const INNER_ARCH = 'M48 100V66a16 16 0 0 1 32 0v34';

/** Drawn icons by tint: the palette is small, so this stays tiny. */
const cache = new Map();

/**
 * @param {string | null} tint  CSS color of the tile, or null for the plain icon
 * @param {number} size  pixel size of the square icon
 * @returns {ImageData}
 */
export function drawIcon(tint, size) {
    const canvas = new OffscreenCanvas(size, size);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas unavailable');
    ctx.scale(size / 128, size / 128);
    ctx.fillStyle = tint ?? SLATE;
    ctx.beginPath();
    ctx.roundRect(4, 4, 120, 120, 28);
    ctx.fill();
    ctx.lineCap = 'round';
    ctx.strokeStyle = tint ? SLATE : LIGHT;
    ctx.lineWidth = 12;
    ctx.stroke(new Path2D(OUTER_ARCH));
    ctx.strokeStyle = tint ? SLATE : GREY;
    ctx.lineWidth = 10;
    ctx.stroke(new Path2D(INNER_ARCH));
    return ctx.getImageData(0, 0, size, size);
}

/**
 * `chrome.action.setIcon` image data for a tint, drawn once per tint.
 * @param {string | null} tint
 * @returns {Record<number, ImageData>}
 */
export function renderIcon(tint) {
    let icons = cache.get(tint);
    if (!icons) {
        icons = Object.fromEntries(SIZES.map(size => [size, drawIcon(tint, size)]));
        cache.set(tint, icons);
    }
    return icons;
}
