---
layout: text.njk
title: Register an Activation
---
{% from "embed.njk" import embed -%}
Activators, tell us which parks you plan to operate from, so hunters know where to find you. Hunters don't need to register. Don't forget to [read the contest rules](/rules/).

{% if site.registrationUrl %}
{% include "registration-form.njk" %}
{% else %}
{{ embed(site.embeds.register, "Activator registration form", 1250) }}
{% endif %}

## Before the contest

Make sure your logger records your park. Loggers made for POTA, such as HAMRS, ACLog and PoLo, already do. For anything else, see [what your log needs](/faq/#required-fields).

If you have any issues, please email us at [{{ site.contactEmail }}](mailto:{{ site.contactEmail }}), or message us on [Facebook]({{ site.facebookUrl }}).
