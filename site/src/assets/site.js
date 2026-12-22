const menuButton = document.querySelector(".menu-button");
menuButton.addEventListener("click", () => {
  const open = menuButton.getAttribute("aria-expanded") !== "true";
  menuButton.setAttribute("aria-expanded", String(open));
});

document.querySelector("[data-print]")?.addEventListener("click", () => window.print());

const carousel = document.querySelector(".carousel");
if (carousel) {
  const list = carousel.querySelector("ul");
  const controls = carousel.querySelector(".carousel-controls");
  const count = list.children.length;
  const current = () => Math.round(list.scrollLeft / list.clientWidth);
  const show = () => (controls.querySelector("span").textContent = `${current() + 1} of ${count}`);
  controls.hidden = false;
  show();
  let timer;
  list.addEventListener("scroll", () => {
    clearTimeout(timer);
    timer = setTimeout(show, 100);
  });
  for (const button of controls.querySelectorAll("button")) {
    button.addEventListener("click", () => {
      const next = (current() + Number(button.dataset.step) + count) % count;
      list.scrollTo({ left: next * list.clientWidth, behavior: "smooth" });
    });
  }
}

const search = document.querySelector("#park-search");
if (search) {
  document.querySelector(".directory-tools").hidden = false;
  const rows = [...document.querySelectorAll("#parks tbody tr")];
  const status = document.querySelector("#park-count");
  search.addEventListener("input", () => {
    const wanted = search.value.trim().toLowerCase();
    let shown = 0;
    for (const row of rows) {
      row.hidden = !row.textContent.toLowerCase().includes(wanted);
      if (!row.hidden) shown++;
    }
    status.textContent = `${shown} ${shown === 1 ? "park" : "parks"}`;
  });
}
