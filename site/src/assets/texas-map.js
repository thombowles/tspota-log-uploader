// A map of Texas with a pin for each park. It is drawn from our own files, so
// visitors' browsers ask no map service for anything. Its colors are style.css's,
// by name, so they follow dark mode.

const TEXAS = [[25.8, -106.7], [36.55, -93.5]];
const NEAR = 24; // How far from a pin, in pixels, a tap still counts.
const TOO_CLOSE = 14; // Pins nearer to each other than this can't be told apart.
const CLOSE_ZOOM = 9;

// `parks` is [{ ref, name, lat, lon }]. `onChoose(park)` is called for a tapped pin.
export async function texasMap(element, parks, onChoose) {
  const L = window.L;
  const response = await fetch('/assets/map/texas.json');
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const shapes = await response.json();
  element.hidden = false;

  const map = L.map(element, {
    zoomSnap: 0.25, minZoom: 4.5, maxZoom: 12, maxBounds: L.latLngBounds(TEXAS).pad(0.35),
    // The page scrolls past the map; the buttons, two fingers or a double click zoom it.
    dragging: !L.Browser.mobile, scrollWheelZoom: false,
  });
  map.attributionControl.setPrefix('').addAttribution('Boundaries: U.S. Census Bureau. Parks: POTA');
  // The land and the city names, below the pins.
  map.createPane('land').style.zIndex = 200;
  map.createPane('cities').style.zIndex = 300;
  const area = (shape, style) => L.geoJSON(shape, { pane: 'land', interactive: false, style }).addTo(map);
  for (const state of shapes.neighbors) area(state, { color: 'var(--map-line)', weight: 1, fill: false });
  area(shapes.texas, { color: 'var(--outline)', weight: 2, fillColor: 'var(--map-land)', fillOpacity: 1 });
  area(shapes.counties, { color: 'var(--map-line)', weight: 1 });
  const fit = () => map.fitBounds(TEXAS, { animate: false, padding: [4, 4] });
  fit();

  for (const city of JSON.parse(element.dataset.cities)) {
    L.marker([city.lat, city.lon], {
      pane: 'cities', interactive: false, keyboard: false,
      icon: L.divIcon({ className: `city${city.minor ? ' minor' : ''}`, html: '<span></span>', iconSize: [0, 0] }),
    }).addTo(map).getElement().firstChild.textContent = city.name;
  }
  const whole = map.getZoom();
  const zoomed = () => {
    element.classList.toggle('zoomed', map.getZoom() >= 6.5);
    // On a phone, one finger moves the map only when there is more of it to see.
    if (L.Browser.mobile) map.dragging[map.getZoom() > whole ? 'enable' : 'disable']();
  };
  map.on('zoomend', zoomed);
  zoomed();

  const pins = new Map(parks.map((park) => {
    const pin = L.circleMarker([park.lat, park.lon], { bubblingMouseEvents: true }).bindTooltip(park.name, { direction: 'top' });
    return [park.ref, { park, pin, look: '' }];
  }));
  const styles = {
    open: { radius: 5, color: 'var(--copper)', weight: 2, fillColor: 'var(--paper)', fillOpacity: 1 },
    quiet: { radius: 3, color: 'var(--map-text)', weight: 1, fillColor: 'var(--paper)', fillOpacity: 1 },
    claimed: { radius: 8, color: 'var(--paper)', weight: 1.5, fillColor: 'var(--link)', fillOpacity: 1 },
  };

  map.on('click', ({ containerPoint }) => {
    const near = [...pins.values()].filter(({ pin }) => map.hasLayer(pin))
      .map((entry) => ({ ...entry, distance: map.latLngToContainerPoint(entry.pin.getLatLng()).distanceTo(containerPoint) }))
      .filter(({ distance }) => distance <= NEAR).sort((a, b) => a.distance - b.distance);
    if (near.length === 0) return;
    const crowd = near.filter(({ distance }) => distance - near[0].distance < TOO_CLOSE);
    if (crowd.length > 1 && map.getZoom() < CLOSE_ZOOM) {
      map.fitBounds(L.latLngBounds(crowd.map(({ pin }) => pin.getLatLng())).pad(0.6), { maxZoom: CLOSE_ZOOM });
    } else {
      onChoose(near[0].park);
    }
  });

  return {
    // `looks` is a Map of reference -> 'open', 'claimed' or 'quiet'. Others are not shown.
    show(looks) {
      for (const [ref, { pin }] of pins) {
        const look = looks.get(ref);
        if (!look) { pin.remove(); continue; }
        pin.setStyle(styles[look]).setRadius(styles[look].radius).addTo(map);
        if (look === 'claimed') pin.bringToFront();
      }
    },
    // Opens a pin's bubble. `content` is an element.
    open(ref, content) {
      const { pin } = pins.get(ref);
      pin.closeTooltip();
      L.popup({ maxWidth: 260, maxHeight: 220, autoPanPadding: [12, 12] }).setLatLng(pin.getLatLng()).setContent(content).openOn(map);
    },
    close: () => map.closePopup(),
    // Moves to the pins shown, or back to all of Texas.
    all: fit,
    goTo(ref) { map.setView(pins.get(ref).pin.getLatLng(), Math.max(map.getZoom(), 8), { animate: false }); },
  };
}
