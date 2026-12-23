---
layout: text.njk
title: Log Upload
---
{% from "embed.njk" import embed -%}
{% set dates = contest | contestDates -%}
Upload your ADIF log (.adi or .adif) and see your score right away. Your log is checked before it is sent, so you can fix problems first. **Logs for the {{ contest.year }} contest are due by {{ dates.deadline }}.** If you need to change something, upload everything again: your newest entry replaces the one before.

Log help: [required fields](/faq/#required-fields) · [N1MM+](/faq/#n1mm) · [WSJT-X](/faq/#wsjtx) · [log submission rules](/rules/#log-submission)

{% if site.uploaderUrl %}
{% include "log-upload-form.njk" %}
{% else %}
{{ embed(site.embeds.logUpload, "Log upload form", 1400) }}
{% endif %}

## Problem with your results?

Use **Copy Results to Clipboard** and paste the results in an email, with a description, to [{{ site.contactEmail }}](mailto:{{ site.contactEmail }}).
