'use strict';

// Page UI: the map of where a photo was taken, drawn from the shapes inside the app.
// Nothing is loaded from a map service. Only a link that people open themselves leads
// to one.
//
//   create({ onCopy })   { node, draw(countries), show(gps, place), setTrouble(retry) }:
//                        draw() once, when the shapes are there; show() for each photo;
//                        setTrouble() with what "Try again" does, when they are missing
//   placeText(place, direction)   "In Switzerland, by the map in this app. …"
const MapView = (() => {
  const SVG = 'http://www.w3.org/2000/svg';
  const POINTS = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
  const PLACES = {
    inside: ({ name }) => `${name}, by the map in this app.`,
    near: ({ name }) => `Near ${name}, by the map in this app.`,
    sea: () => 'At sea, or between countries.',
    border: () => 'On a border, or close to one.',
    invalid: () => 'Not a place on the map.',
  };

  const compass = (degrees) => POINTS[Math.round(degrees / 45) % 8];

  function placeText(place, direction = null) {
    const words = [PLACES[place.reason](place.country)];
    if (direction !== null) words.push(`The camera pointed ${compass(direction)} (${Math.round(direction)}°).`);
    return words.join(' ');
  }

  function draw(name, attributes = {}, ...children) {
    const node = document.createElementNS(SVG, name);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    node.append(...children);
    return node;
  }

  function create({ onCopy }) {
    const { make } = Dom;
    const zooms = Geo.ZOOMS.map(({ key }) => key);
    let zoom = 1;
    let at = null; // { latitude, longitude, direction }
    let shapes = new Map(); // The paths, by country.
    let chosen = null;

    const land = draw('g', { id: 'map-land', class: 'map-land' });
    const highlight = draw('g', { class: 'map-here' });
    const arrow = draw('path', { class: 'map-arrow', d: 'M0 -8V-19M-4 -15L0 -20L4 -15' });
    const marker = draw('g', { class: 'map-marker' }, draw('circle', { r: 11, class: 'map-halo' }), arrow, draw('circle', { r: 5, class: 'map-dot' }));
    // Three times, so that there is land on both sides of the date line.
    const copies = [-360, 360].map((x) => draw('use', { href: '#map-land', x }));
    const picture = draw('svg', { class: 'map-picture', role: 'img', tabindex: 0, 'aria-describedby': 'map-place', 'aria-label': 'Map of where the photo was taken. Press plus or minus to zoom.' }, land, ...copies, highlight, marker);
    const button = (text, label, step) => {
      const node = make('button', { type: 'button', class: 'button map-button', 'aria-label': label }, text);
      node.addEventListener('click', () => step());
      return node;
    };
    const closer = button('+', 'Zoom in', () => zoomTo(zoom + 1));
    const wider = button('−', 'Zoom out', () => zoomTo(zoom - 1));
    const numbers = make('span', { class: 'map-numbers' });
    const copy = make('button', { type: 'button', class: 'button small' }, 'Copy');
    const trouble = make('p', {}, 'The map couldn’t be loaded.');
    const again = make('button', { type: 'button', class: 'button' }, 'Try again');
    const broken = make('div', { class: 'map-trouble', hidden: true }, trouble, again);
    const place = make('p', { id: 'map-place', class: 'map-place' });
    // On phones the exact place and the link are behind a button.
    const short = make('span', { class: 'map-short phone-only' });
    const info = make('button', { type: 'button', class: 'button map-button map-info phone-only', 'aria-label': 'More about the place', 'aria-expanded': 'false', 'aria-controls': 'map-more' }, Dom.icon('info'));
    const link = make('a', { target: '_blank', rel: 'noopener noreferrer', 'aria-describedby': 'map-warning' }, 'Open in OpenStreetMap');
    const node = make('section', { class: 'map', 'aria-label': 'Where it was taken' },
      make('div', { class: 'map-frame' }, picture, broken, make('div', { class: 'map-zoom', role: 'group', 'aria-label': 'Zoom of the map' }, closer, wider), make('div', { class: 'map-chip' }, short, make('span', { class: 'map-exact' }, numbers, copy)), info),
      make('div', { class: 'map-more', id: 'map-more' }, place, make('p', { class: 'note' }, make('span', { id: 'map-warning' }, 'OpenStreetMap shows the exact spot. Opening it sends these coordinates there.'), ' ', link)));

    function openInfo(isOpen) {
      node.classList.toggle('is-open', isOpen);
      info.setAttribute('aria-expanded', String(isOpen));
    }
    info.addEventListener('click', () => openInfo(!node.classList.contains('is-open')));

    const isDrawn = () => shapes.size > 0;

    function update() {
      const box = Geo.viewBox(at.longitude, at.latitude, zooms[zoom]);
      picture.setAttribute('viewBox', box.join(' '));
      // The marker keeps its size at every zoom.
      const { x, y } = Geo.project(at.longitude, at.latitude);
      marker.setAttribute('transform', `translate(${x} ${y}) scale(${box[2] / 500})`);
      picture.dataset.zoom = zooms[zoom];
      for (const [own, isEnd] of [[closer, zoom === zooms.length - 1], [wider, zoom === 0]]) own.setAttribute('aria-disabled', String(isEnd));
    }

    function zoomTo(next) {
      if (!at || !zooms[next] || next === zoom) return;
      zoom = next;
      update();
      Dom.announce(`Map: ${Geo.ZOOMS[zoom].label.toLowerCase()}`);
    }

    function drawCountries(countries) {
      if (isDrawn()) return;
      shapes = new Map(countries.map((country) => [country, draw('path', { d: Geo.pathData(country) })]));
      land.append(...shapes.values());
      broken.hidden = true;
      picture.removeAttribute('hidden');
    }

    function show({ latitude, longitude, direction: text }, found) {
      const direction = Geo.directionDegrees(text);
      if (at?.latitude !== latitude || at?.longitude !== longitude) {
        zoom = 1;
        openInfo(false);
      }
      at = { latitude, longitude };
      Dom.setText(numbers, `${latitude.toFixed(4)}, ${longitude.toFixed(4)}`);
      copy.setAttribute('aria-label', `Copy the coordinates ${Geo.decimal(latitude, longitude)}`);
      link.href = Geo.osmUrl(latitude, longitude);
      Dom.setText(short, found?.country ? `${found.reason === 'near' ? 'Near ' : ''}${found.country.name}` : numbers.textContent);
      Dom.setText(place, found ? placeText(found, direction) : '');
      arrow.toggleAttribute('hidden', direction === null);
      if (direction !== null) arrow.setAttribute('transform', `rotate(${direction})`);
      if (found?.country !== chosen) {
        chosen = found?.country ?? null;
        highlight.replaceChildren(...(shapes.has(chosen) ? [shapes.get(chosen).cloneNode()] : []));
      }
      update();
    }

    function setTrouble(retry) {
      broken.hidden = false;
      picture.setAttribute('hidden', '');
      again.onclick = retry;
    }

    copy.addEventListener('click', () => onCopy(Geo.decimal(at.latitude, at.longitude)));
    picture.addEventListener('keydown', (event) => {
      const next = { '+': zoom + 1, '=': zoom + 1, '-': zoom - 1, _: zoom - 1, 0: 0 }[event.key];
      if (next === undefined || event.ctrlKey || event.metaKey || event.altKey) return;
      zoomTo(next);
      event.preventDefault();
    });
    picture.addEventListener('dblclick', () => zoomTo(zoom + 1));

    return { node, draw: drawCountries, show, setTrouble };
  }

  return { create, placeText };
})();
