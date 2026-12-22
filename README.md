# TSPOTA log uploader

Log upload and scoring for Texas State Parks On The Air.

- The files in this folder are the Google Apps Script web app: `Code.gs`
  (server), `HTML.html`, `JavaScript.html` and `Style.html` (the form), and
  `appsscript.json`. The spreadsheet and folder ids and the contest dates are
  not in the code; they are set as Script Properties in the Apps Script project.
- [`worker/`](worker/README.md) is an experimental port to Cloudflare Workers.
