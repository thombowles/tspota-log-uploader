// The Share button: the phone's own share sheet, or copying the link.

const button = document.querySelector("#share");
const status = document.querySelector("#shared");

if (button && (navigator.share || navigator.clipboard)) {
  button.hidden = false;
  if (!navigator.share) button.textContent = "Copy link";
  button.addEventListener("click", async () => {
    const url = location.origin + location.pathname;
    try {
      if (navigator.share) {
        await navigator.share({ title: document.title, url });
      } else {
        await navigator.clipboard.writeText(url);
        status.textContent = "Link copied.";
      }
    } catch (error) {
      // Closing the share sheet also ends up here.
      if (error.name !== "AbortError") status.textContent = `Copy this link: ${url}`;
    }
  });
}
