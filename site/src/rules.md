---
layout: text.njk
title: Rules
pageClass: rules
eleventyComputed:
  description: "Official {{ contest.year }} contest rules for Texas State Parks On The Air (TSPOTA)."
---
{% set dates = contest | contestDates -%}
<p class="rules-meta">Rules last modified: {{ dates.rulesLastModified }}. These rules are for the {{ contest.year }} contest, {{ dates.range }}. <button type="button" class="link" data-print>Print or save as PDF</button></p>

<nav class="contents" aria-label="On this page">

1. [Objective](#objective)
1. [Contest Period](#contest-period)
1. [Locations](#locations)
1. [Modes, Bands, and Exchange](#modes-bands-and-exchange)
1. [Operating Classes](#operating-classes)
1. [Scoring](#scoring)
1. [Awards and Certificates](#awards-and-certificates)
1. [Log Submission](#log-submission)
1. [Miscellaneous](#miscellaneous)

</nav>

## Objective

To encourage ham radio operators to visit Texas State Parks and experience the fun of Parks-on-the-Air activations, and to activate from as many of our Texas state parks over the contest weekend as possible. The entire process is largely based on the honor system (although we may cross-check logs for the top activators).

## Contest Period

1. **The contest starts** {{ dates.start.full }}.
1. **The contest ends** {{ dates.end.full }}.
1. **Logs are due** by {{ dates.deadline }}.
1. Stations may work the entire contest period. Note – unless activating from a campground, operating hours are subject to park rules (e.g., many parks close to non-campers at 10:00 pm). Obey all such rules.

{% include "calendar.njk" %}

## Locations

1. Texas State Parks as shown on the [Park Directory](/park-directory/) on this website. Stations must be located within the park, per standard [POTA rules](https://docs.pota.app/docs/rules.html).
1. For stations operating from within a Texas State Park (Activators), all components of the Amateur Radio station (operator, transceiver, antenna) must be physically present on the property of the claimed Texas State Park. Activation from parking lots, visitor's centers and other publicly accessible property within the bounds of the claimed State Park entity is acceptable.

## Modes, Bands, and Exchange

1. Operation in all modes is permitted.
1. FT8 and other digital modes (PSK, RTTY) are permitted. Each mode (FT8, FT4, RTTY, etc.) counts as a separate contact. Note: As with POTA, fully automated contacts are prohibited. That means participants must disable WSJT-X (or other software) automatic exchange options, including options such as "Calling CQ Forces Call 1st." Make sure to read the [Log Submission](#log-submission) section below to ensure your digital QSOs are counted toward the correct park.
1. Operation on all Amateur bands is permitted, except on 60 meters, 30 meters, 17 meters and 12 meters. We encourage participation within the General Licensee portions of the bands.
1. Exchange. Use the standard POTA exchange.
    1. Activators will transmit a signal report, with or without the park identifier. E.g., "You are 59 in park US-3051" or "UR 599 BK"
    1. Hunters should transmit a signal report and state. E.g., "You are 59 in Idaho" or "599 ID BK". Foreign stations use "DX" for the state.
    1. Park-to-park contacts should include the park number, especially if in another Texas park.
    1. For FT8/FT4, use the standard exchange of signal strength and grid.
1. Call signs and exchange information must be received over the air via amateur bands, and logged by both stations for a complete contest QSO.

## Operating Classes

1. Activator Operating Classes. Only one call sign may be used for a submitted log. A given call sign may only be used in one park at a time except where park boundaries overlap. Activators should [register their activation](/register/) on this website PRIOR to event start time (Do this early as it gives Hunters a way to know that you are activating a Texas State Park).
    1. **SOTXP – Single Operator Texas State Park**. One person performs all transmitting, receiving, and logging functions and equipment and antenna adjustments.
    1. **MSTXP – Multi-operator Single transmitter Texas State Park**. Stations are allowed only one transmitted signal at any given time. Station Log is to be submitted under one Station Call Sign even though there could be more than one licensed operator. Multiple operators using the same call must all be within the same park boundary.
    1. **MMTXP – Multi-operator Multiple transmitter Texas State Park**. A maximum of one transmitted signal is allowed per band at any given time. The station log is to be submitted under one station call sign, even though there could be more than one licensed operator and more than one transmitter at a given operating site. Multiple operators using the same call must all be within the same park boundary.
1. Hunter Operating Classes. Transmitter not located inside a Texas State Park. QSO with stations other than Texas State Park Activators do not count toward their Total Score.
    1. **SO – Single Operator - All Stations outside a Texas State Park**. One person performs all transmitting, receiving, and logging functions and equipment and antenna adjustments.

## Scoring

1. Stations may be worked once per band per mode per park for QSO count.
1. **QSO Points**
    1. Each non-duplicate phone or digital contact completed within the stated rules is worth one point.
    1. Each non-duplicate CW contact completed within the stated rules is worth two points.
1. **Multipliers**
    1. For Hunters — Each unique Texas state park worked is a multiplier (Example: If a park is worked on Phone and CW on any band it counts as one multiplier). The maximum score multiplier is the number of Texas State Parks on the [Park Directory](/park-directory/) on this website.
    1. For Activators — Each unique Texas state park worked is a multiplier. (Example: If a park is worked on Phone and CW on any band; it counts as one multiplier).
    1. For Activators — Each unique Texas State park activated is a multiplier. (IE, Successful activation of two parks doubles the park ACTIVATOR's score before bonus points.)
    1. **Power**
        1. QRP (<= 5 watts CW/Digital, <= 10 watts SSB) = 3X
        1. LOW (<= 150 Watts) = 2X
        1. HIGH (> 150 Watts) = 1X
        1. All contacts at all parks must meet the designated power limits. All designations are on the honor system.
1. **Bonus Points**
    1. Five (5) additional points for working the host club station, K5LRK, once per contest.
    1. Fifty (50) additional points for Activators who activate more than three (3) parks during the contest period.
    1. Fifty (50) additional points to the final score for working and logging the same Activator call in three (3) different parks throughout the contest period.
    1. Fifty (50) additional points for Activators that submit a photo of the Texas State Park entrance sign with station operators and write a note about their experience in the park in the online log upload form.
1. **Score calculation**
    1. For Activators — Total score = total QSO points X (power multiplier + Texas State Parks worked multiplier + Texas State Parks activated multiplier) + bonus points.
    1. For Hunters — Total score = total QSO points X (power multiplier + Texas State Parks worked multiplier) + bonus points.

## Awards and Certificates

1. **Texas Amateur Radio Club AGGREGATE Award**
    1. Amateur Radio Clubs are encouraged to have members activate Texas State Parks and log their activity under their personal call signs, but also indicate their club affiliation in the online log upload form. The club with the highest aggregate total score from their members' activations will receive the Amateur Radio Club AGGREGATE Award.
1. **Activated 5 or More TSPOTA Certificate**
    1. Clubs or individuals who activate (5) or more Texas State Parks are eligible to receive a Texas State Parks On The Air Activated Five certificate.
    1. Club call signs may be used only once for one Texas State Park Activation, but individuals may submit as many logs as parks they activate.
    1. Individuals will be eligible to receive a Park Activation Certificate as an individual or as a Club AGGREGATE member. Final results will be on this website.
1. **Worked 5 or More TSPOTA Certificate**
    1. Clubs and/or individuals who work five (5) or more active Texas State Parks are eligible to receive a Texas State Parks On The Air Worked Five certificate.
    1. Final results will be on this website.
1. **K5LRK Special Event Certificate**
    1. The Lake Area Amateur Radio Klub will be activating the Isle du Bois State Park on Lake Ray Roberts as a special event to commemorate the founder of the Texas State Parks On The Air contest, Tom, K5EIJ.
    1. Stations working K5LRK during this event will also be eligible to receive the special Event certificate located on this website after the contest. Final results will be on this website.

## Log Submission

1. All logs must be submitted by {{ dates.deadline }}, immediately following the event.
1. Your log must be uploaded in ADIF format to the TSPOTA website. Check the [FAQ](/faq/) for help preparing your log for upload and for additional help with logging software.
1. Step 1: Prepare your log(s) for submission.
    1. For Activators:
        1. (1) You must indicate the park(s) you activated in a filename formatted as for POTA: CALL@US-PARK_ID (ex. KE5CW@US-3051); and (2) note this additional requirement, for all in-Texas park-to-park contacts, you must enter the worked park number in the `<SIG_INFO>` field. Many logging programs will do this automatically (ACLog by N3FJP, for example, if properly configured), but if these fields are not entered automatically, it is quite easy to add them using any text editor or [ADIF Master](https://www.dxshell.com/adif-master.html). **Note**: You can combine all your activations into one log as long as the `<MY_SIG_INFO>` field indicates the activated park number for every QSO, otherwise the log uploader form will fallback to using the naming convention above.
        1. TSPOTA is not associated with POTA. Activators must also submit .adi logs to POTA for the usual credits there.
    1. For Hunters
        1. You must enter the worked park number in the `<SIG_INFO>` field. Many logging programs will do this automatically (ACLog by N3FJP, for example, if properly configured), but if these fields are not entered automatically, it is quite easy to add them using any text editor.
1. Step 2: Go to the [Log Upload](/log-upload/) page, fill out the form, and upload your logs.
    1. Once you submit your log(s), they will be automatically checked and any errors or discrepancies will be noted. You are free at that point to correct the logs and resubmit them. Previous logs will be automatically overwritten.
1. TSPOTA is a fun event based on the honor system. Logs and scores will generally be accepted as submitted, except that the top scorers in each category may have their logs cross-checked. The organizers reserve the right to check any logs.
1. If you encounter any difficulties in preparing the logs or uploading them, we are available to help. Reach out to <{{ site.contactEmail }}> for support.
1. If any of the automatically generated logs or scores do not match your calculations, please contact <{{ site.contactEmail }}> and we will work with you to resolve the issue.

## Miscellaneous

1. All standard [POTA rules](https://docs.pota.app/docs/rules.html) apply.
1. The use of spotting nets on repeaters, packet nodes, simplex operation, and telephone or by any other means is permissible and encouraged, especially on the POTA website.
1. Contacts made through repeaters, digi-peaters, internet, or gateways are not permitted.
1. Observe all park rules. If you intend to use a park pavilion, be sure to follow the park's requirements for reservations, payment, etc.
1. Obey all instructions from park officials. If a park ranger asks you to relocate, keep the noise down, turn off the lights, whatever, please comply.
1. Amateurs activating a Texas State Park should be courteous and welcoming to all visitors observing all posted park rules and State Park staff instructions.

<h2 class="unnumbered" id="additional-help">Additional Help and Guidance</h2>

Be sure to check out the [TSPOTA FAQ](/faq/) for additional help with log preparation and submission. Including N1MM UDC Setup, logging apps, preparing WSJT-X log files for submissions, and more.
