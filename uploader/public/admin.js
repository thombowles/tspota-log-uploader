// Small conveniences on the admin pages. Everything works without them.
(() => {
  // On a phone the menu scrolls sideways: start at the page that is open.
  const menu = document.getElementById('menu');
  const here = menu.querySelector('[aria-current]');
  if (here) menu.scrollLeft = here.offsetLeft - menu.offsetLeft - 16;

  const copy = document.getElementById('copy');
  if (copy) {
    const status = document.getElementById('copied');
    copy.hidden = false;
    copy.addEventListener('click', async () => {
      const reply = document.getElementById('reply');
      try {
        await navigator.clipboard.writeText(reply.value);
        status.textContent = 'Copied. Paste it into an email.';
      } catch {
        const folded = reply.closest('details');
        if (folded) folded.open = true;
        reply.select();
        status.textContent = 'Press Ctrl+C or ⌘C to copy the selected text.';
      }
    });
  }
})();
