// Dark mode follows the device until someone picks one with the button. The
// website's theme.js does the same. This runs before the page is drawn, so the
// wrong colors never flash.
(() => {
  const styles = document.getElementById('dark');
  const byDevice = styles.media; // Leaves printing light.
  const device = matchMedia('(prefers-color-scheme: dark)');

  // Some browsers block storage; the choice then lasts for the page.
  let choice = null;
  try { choice = localStorage.getItem('theme'); } catch {}
  const isDark = () => (choice ? choice === 'dark' : device.matches);

  function apply() {
    styles.media = { dark: 'screen', light: 'not all' }[choice] ?? byDevice;
    document.querySelector('.theme-button')?.setAttribute('aria-pressed', String(isDark()));
  }
  apply();
  device.addEventListener('change', apply);

  document.addEventListener('DOMContentLoaded', () => {
    const button = document.querySelector('.theme-button');
    button.hidden = false;
    apply();
    button.addEventListener('click', () => {
      const dark = !isDark();
      // Picking what the device says goes back to following it.
      choice = dark === device.matches ? null : dark ? 'dark' : 'light';
      try {
        if (choice) localStorage.setItem('theme', choice);
        else localStorage.removeItem('theme');
      } catch {}
      apply();
    });
  });
})();
