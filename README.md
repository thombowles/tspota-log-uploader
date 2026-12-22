# TSPOTA

Everything behind Texas State Parks On The Air (TSPOTA). Each folder is a
separate piece with its own README and its own deployment.

| Folder | What it is |
| --- | --- |
| `site/` | The TSPOTA website |
| [`uploader/`](uploader/README.md) | Log upload, scoring, and the organisers' admin page: a Cloudflare Worker |
| [`apps-script/log-uploader/`](apps-script/log-uploader) | The original Google Apps Script log uploader, which `uploader/` replaces |

The Apps Script spreadsheet and folder ids and the contest dates are not in the
code; they are set as Script Properties in the Apps Script project.
