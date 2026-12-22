---
layout: text.njk
title: Help and FAQ
---
<nav class="contents" aria-label="On this page">

- [File types](#file-types)
- [Required fields](#required-fields)
- [N1MM+](#n1mm)
- [WSJT-X](#wsjtx)
- [ACLog](#aclog)
- [HAMRS](#hamrs)
- [Ham2k PoLo](#polo)

</nav>

<h2 id="file-types">What file types are supported for TSPOTA log submission?</h2>

ADI/ADIF files are supported for TSPOTA log submission. No other file types are supported at this time.

<h2 id="required-fields">What fields are required in my ADI/ADIF file?</h2>

In addition to the standard QSO fields (qso_date, time_on, call, freq, mode, station_callsign) the following fields below are required. All POTA loggers will add these fields, so if you are already using an app like HAMRS, ACLog, or PoLo you're all set. Make sure the "US-" prefix is present for all park reference numbers; "US-3051" is valid, "3051" is not.

- **my_sig_info** is required **for every activator QSO**. This field indicates the activated park identifier.
- **sig_info** is required **for every hunter QSO** and **for every activator Park to Park** QSO. This field indicates the park that was worked.

**Special Note for Activators:** In some cases the **my_sig_info** field may not be in the log, like in wsjtx logs, so as long as the log file name is named **[callsign]@[park-id].adif** (example: KE5CW@US-3051.adif) the online log uploader will fall back to using the park-id in the filename. Also, if for some reason the station_callsign field is missing, the callsign from the log file name will be used.

**Note**: Even if you use the log file name in place of the my_sig_info field, the **sig_info** will still need to be present for any park to park credit and for all hunter QSOs. The **comment** field (like in WSJTX logs), and APP_N1MM_EXCHANGE1 field (found in the N1MM udc adif log) will also be evaluated for worked park data as an alternative to **sig_info**.

<h2 id="n1mm">Using the N1MM+ TSPOTA User Defined Contest File</h2>

For those that prefer a contest logger, we have a set of N1MM+ User Defined Contest (UDC) files available.

**Before the Contest**

1. Go to <https://n1mmwp.hamdocs.com/mmfiles/tx-parks-zip/>
1. Download TX-Parks.zip.
1. UnZip the file and follow the instructions in the README file to install the UDC.
1. For activators, it's recommended to set up a new log for each new park that you activate.

**During the Contest**

1. Enter QSOs as you would normally. In the exchange field, enter the state, province, or park number (for park to park).

**Note**: N1MM will not allow hyphens, so a park number of USXXXX format is required here (US-XXXX won't work). Any valid TX State Park numbers will still be counted toward your multiplier.

**After the Contest:**

1. Export the log in ADIF format
1. For activators, rename the log file to `STATIONCALL@US-XXXX.adi` (additional text can also be appended after the park number)

<h2 id="wsjtx">Preparing WSJTX logs for TSPOTA submission</h2>

**For Activators**:

1. Before the contest — Start with a new wsjtx_log.adi file for each park that you activate.
1. During the contest — use the comment field in the WSJTX log prompt to log any Park-to-Parks that you worked (in US-XXXX format).
1. After the contest — rename the wsjtx_log.adi to `CALL@US-XXXX.adi` (ex, `KE5CW@US-3051.adi`)
1. Upload your log(s) using the [Log Upload](/log-upload/) page.

**For Hunters**:

1. Start with a new wsjtx_log.adi file for the contest.
1. During the contest, use the comment field in the WSJTX log prompt to log the park number that you worked (in US-XXXX format)
1. After the contest, upload your log using the [Log Upload](/log-upload/) page.

<h2 id="aclog">Using N3FJP ACLog logger for TSPOTA</h2>

Check out the excellent instructions on the POTA website for how to [configure ACLog for POTA](https://docs.pota.app/docs/activator_reference/n3fjp_guide.html).

<h2 id="hamrs">Using HAMRS logger for TSPOTA</h2>

1. Select "**New Logbook**"
1. Give the Log a **name**, (like "KE5CW@US-3051")
1. Select the **"Parks on The Air" template**, then "Save"
1. For **Activators,** Once in the log, make sure you fill out the **Frequency**, **Band**, **Mode**, **My Park**, and (My) **Callsign** fields.
1. For **Hunters**, select the **POTA Spots tab** and click "**Copy**" on any of the US-TX State Park spots. The park, call, frequency, and band info will automatically populate for the QSO.
1. When ready to submit your log, click the **cog next to your log** in the **Logbooks page** and **Export as .ADI**

**Note:** If you are an activator, you can continue to use the same log, just change the **MY PARK** field as you move to different parks. Otherwise, you can upload multiple logs if you prefer to create one log file per park.

<img class="figure" src="/assets/img/hamrs.png" width="930" height="1019" loading="lazy" alt="HAMRS log for KE5CW@US-3051 with the My Park and My Callsign fields filled in">

<h2 id="polo">Using Ham2k Portable Logger (PoLo) for TSPOTA</h2>

1. Tap **New Operation** > **Add Activity** > **Parks On The Air**
    - **For Activators:** Search for the park by name or reference, then tap the park name to add to the log. A separate log will need to be recorded for each park you activate, since PoLo doesn't support switching parks in the middle of the log.
    - **For Hunters:** Select the spots tab and select a Texas State Park activator in the list. The QSO fields will be automatically populated with their park, frequency, and mode details.
1. To export the log, navigate to **Operation** > **Manage Operation Logs** > **POTA ADIF** and save the file.

**Note**: Check out the [Tips and Tricks](https://polo.ham2k.com/docs/polo-features/tips-and-tricks/) in the PoLo manual for shortcut commands to quickly change frequency, band, mode, etc.

<img class="figure" src="/assets/img/polo.png" width="802" height="746" loading="lazy" alt="PoLo operation screen for KE5CW at US-3051, Ray Roberts Lake State Park">
