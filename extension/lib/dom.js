/** Small DOM helpers shared by the popup and options page. */

const SVG = 'http://www.w3.org/2000/svg';

/**
 * @template {HTMLElement} T
 * @param {string} id
 * @returns {T}
 */
export function byId(id) {
    const el = document.getElementById(id);
    if (!el) throw new Error(`missing #${id}`);
    return /** @type {T} */ (el);
}

/** @param {unknown} error */
export function errorText(error) {
    return error instanceof Error ? error.message : String(error);
}

/**
 * The arch from the toolbar icon, in a profile's color. Decorative: the name beside it
 * carries the meaning.
 * @param {string} color  CSS color
 * @param {number} [size]
 * @returns {SVGSVGElement}
 */
export function arch(color, size = 18) {
    const svg = document.createElementNS(SVG, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('aria-hidden', 'true');
    svg.classList.add('arch');
    const path = document.createElementNS(SVG, 'path');
    path.setAttribute('d', 'M5 21V11a7 7 0 0 1 14 0v10');
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', color);
    path.setAttribute('stroke-width', '3.5');
    path.setAttribute('stroke-linecap', 'round');
    svg.append(path);
    return svg;
}
