# Paylocity's react-widgets dropdown lists did not keep the choice

Found 2026-12-06 while triaging Paylocity run <run id> (Air Combat Effectiveness Consulting Group) for Track 184; not fixed there.
Run ids are first eight characters; no saved value is recorded here.

Run <run id>'s react-widgets dropdown lists (ids `info.smsOptedIn`, `info.haveYouWorkedWithUsBefore`, `educationHistory.country.0`, `educationHistory.state.0`) paused "the site did not keep the choice".
The captured `info.smsOptedIn` region shows `div#info.smsOptedIn[role=combobox].rw-dropdownlist` with an `rw-input` value and a `ul[role=listbox]` of `li[role=option]`.

Cause: not investigated.
Next step: a capture of a pick on one of these lists (the DOM before and after the click, and the value the widget shows).

fixture: none yet
