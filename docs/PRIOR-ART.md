# Prior art

Before writing Tab Tender, the source and issue trackers of existing extensions were read (December 2026). Three were
studied closely, as the strongest open examples of each half of the problem. No code or data was copied from any of them.

## Tab Reloader

[james-fray/tab-reloader](https://github.com/james-fray/tab-reloader), about 150 stars. The most complete open
extension for refreshing tabs.

- **Learned:** timers can survive a restart by matching addresses; restored tabs can appear late, so the search has to go
  on for a while.
- **Done differently:** it has one alarm per tab id (D3). A refresh that can't happen is skipped for a whole interval
  (D4). Timers set together fire together, where Tab Tender leaves half a second between reloads. Its popup shows more
  than 20 options, where Tab Tender keeps rarely used ones on the settings page.
- **From its issues:** intervals not being respected, and requests for shorter ones than the browser can keep (D15).

## Tab Session Manager

[sienori/Tab-Session-Manager](https://github.com/sienori/Tab-Session-Manager), about 2,500 stars. The reference for
saving and restoring sets of tabs.

- **Learned:** large sets must not load all at once.
- **Done differently:** to delay loading it can open a placeholder page of its own, and its issues include tabs that
  won't open. Tab Tender only opens the real address, and uses Firefox's built-in delayed tabs where they exist. Sets are
  ordinary bookmarks, not a private database (D10).

## ClearURLs

[ClearURLs/Addon](https://github.com/ClearURLs/Addon), about 5,200 stars. The reference for removing tracking parameters.

- **Learned:** keep the original encoding of what stays; compare parameter names after decoding; some trackers come after
  `#`.
- **Done differently:** it changes requests while you browse, and Tab Tender does that only if you turn it on (D8, D29).
  The rule list is our own (D7).

## Link Sanitizer

[modcoretech/link-sanitizer](https://github.com/modcoretech/link-sanitizer), and the maintainer's
[fork](https://github.com/vitorhmcorreia/link-sanitizer) of its version 3.1. Its features moved into Tab Tender: cleaning
while browsing, clean links from the menu, cleaning pasted links, and the list with totals. The code is new.

- **Learned:** which names its list had and ours lacked; keep the original link next to the clean one.
- **Done differently:** how addresses are cleaned while browsing (D30), and which names count as trackers (D32).
- **Upstream since the fork:** 3.2 (October 2026) was read in full. Worth having were exact matching of names, which Tab
  Tender already did, and a page for the history, which is now part of the settings. The rest is a new design, and
  catching clicks in pages (D30). It lists HubSpot's `__hsfp`, `__hssc` and `__hstc` with one underscore, so those are
  no longer removed there.

## Also read

- [salvoventura/save-my-tabs](https://github.com/salvoventura/save-my-tabs), the closest match for saving tabs. It finds
  its folder by name, and one issue reports existing bookmarks being deleted from a selected folder. Tab Tender uses ids
  and only ever adds (D10). Its most requested features (nested folders, skipping pinned tabs, closing tabs afterwards,
  all windows) are in the first version.
- [Claxtastic/just-refresh](https://github.com/Claxtastic/just-refresh), a minimal one-click refresher.
