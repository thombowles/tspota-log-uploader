---
layout: text.njk
title: Check my log
description: Check your ADIF log for mistakes before you enter it in the Texas State Parks On The Air contest.
---
{% set dates = contest | contestDates -%}
See what is wrong with your log, and how to fix it, before you send it in. Your log is read here in your browser: **nothing is sent or saved**, and you can check as often as you like.

Before the contest, try it with a log from another weekend. It is a good way to find out whether your logging program saves the park numbers.

{% include "check-log-form.njk" %}
