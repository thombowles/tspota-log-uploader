# TSPOTA

Everything behind Texas State Parks On The Air (TSPOTA). Each folder is a
separate piece with its own README and its own deployment.

| Folder | What it is |
| --- | --- |
| `site/` | The TSPOTA website |
| [`uploader/`](uploader/README.md) | Log upload, scoring, the weekly park list update, backups, and the organisers' admin site: a Cloudflare Worker |
| [`registration/`](registration/README.md) | Activator registration and scheduled activations: a Cloudflare Worker |
| [`certificates/`](certificates/README.md) | Certificate download: a Cloudflare Worker |
| [`rehearsal/`](rehearsal/README.md) | A practice run of contest weekend, on a separate test copy |
| [`apps-script/`](apps-script) | The original Google Apps Script projects these replace. `park-directory/` is replaced by a page in `site/` |

The Apps Script spreadsheet and folder ids and the contest dates are not in the
code; they are set as Script Properties in the Apps Script project.
