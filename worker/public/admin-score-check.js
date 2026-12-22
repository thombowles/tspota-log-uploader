// The "Check entries" button on /admin/reports/score-check.
(() => {
  const button = document.getElementById('check');
  const progress = document.getElementById('progress');
  const cells = [...document.querySelectorAll('[data-check]')];

  button.addEventListener('click', async () => {
    button.disabled = true;
    let different = 0;
    let failed = 0;
    for (const [i, cell] of cells.entries()) {
      progress.textContent = `Checking ${i + 1} of ${cells.length}`;
      try {
        const response = await fetch(`/admin/submission/${cell.dataset.check}/check`);
        if (!response.ok) throw new Error(`error ${response.status}`);
        const result = await response.json();
        if (result.problem) throw new Error(result.problem);
        cell.textContent = result.changed ? `${result.current} (different)` : 'Same';
        cell.className = result.changed ? 'different' : '';
        if (result.changed) different++;
      } catch (error) {
        failed++;
        cell.textContent = `Could not check: ${error.message}`;
      }
    }
    progress.textContent = `Done. ${different} different${failed ? `, ${failed} could not be checked` : ''}.`;
    button.disabled = false;
  });
})();
