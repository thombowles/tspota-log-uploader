// Shows the photos approved in the log uploader's admin page. The list is read
// each time the page opens, so approving a photo needs no change to this site.

const gallery = document.querySelector("#gallery");
const status = document.querySelector("#gallery-status");

// Text from entrants is only ever set as text, never as HTML.
function item(photo) {
  const link = document.createElement("a");
  link.href = photo.url;
  const img = document.createElement("img");
  img.src = photo.url;
  img.loading = "lazy";
  const place = [photo.callsign, (photo.parks ?? []).join(", "), photo.year].filter(Boolean).join(" · ");
  img.alt = photo.caption || (place ? `Photo from ${place}` : "Photo from a TSPOTA activation");
  link.append(img);
  const li = document.createElement("li");
  li.append(link);
  for (const text of [photo.caption, place]) {
    if (!text) continue;
    const p = document.createElement("p");
    p.textContent = text;
    li.append(p);
  }
  return li;
}

if (gallery.dataset.feed) {
  try {
    const response = await fetch(gallery.dataset.feed);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const { photos } = await response.json();
    const usable = photos.filter((photo) => /^https?:\/\//.test(photo.url));
    if (usable.length) {
      gallery.querySelector("ul").append(...usable.map(item));
      status.hidden = true;
    }
  } catch (error) {
    console.error("Photo list could not be loaded", error);
    status.textContent = "Photos can't be loaded right now. Please try again later.";
  }
}
