---
layout: text.njk
title: Log Upload
---
{% from "embed.njk" import embed -%}
- Repeat submissions for the same station call will overwrite previous submissions.
- Multiple log files are supported in a single submission.
- If you see a problem with your submission results, click the 'Copy Results to Clipboard' button and paste the results in an email, along with a description, to [{{ site.contactEmail }}](mailto:{{ site.contactEmail }}).

**Helpful Resources:** [Preparing N1MM+ logs](/faq/#n1mm) · [Preparing WSJTX logs](/faq/#wsjtx) · [What fields are required in my ADI/ADIF File?](/faq/#required-fields) · [Log submission rules](/rules/#log-submission)

{% if site.uploaderUrl %}
## Log upload form

{% include "log-upload-form.njk" %}
{% else %}
{{ embed(site.embeds.logUpload, "Log upload form", 1400) }}
{% endif %}
