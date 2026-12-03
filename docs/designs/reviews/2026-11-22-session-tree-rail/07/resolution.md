# Cycle 07 resolution

Status: failed gate. No target edits during the review. All items are `deferred` pending the user's
direction.

| Item | Disposition | Reason / next action |
| --- | --- | --- |
| B01 Mark-as-read | deferred | One change: add the item to the read-only branch and keep `!readOnly`; test in the list suite. |
| B02 Reveal/watermark | deferred | State the exact limit rule, include root targets, explain the shipped-rule divergence. |
| B03 Architecture edit | deferred | Give full before → after strings and a check command. |
| B04 roster authority | deferred | Use the roster id set / `workspacesListed`; prune in the state updater. |
| B05 menu/Add workspace | deferred | Name the list file and the six-radio/one-separator composition. |
| B06 vocabulary | deferred | Define included/owner/available; separate excluded vs absent parent copy. |
| B07 Delete | deferred | Declare `deleteEligible: false` for tree rows or add a deletion contract. |
| B08 contracts | deferred | Complete the hook/row types and null case. |
| B09 CSS scroll | deferred | Name the marker class, module, focus target and 12rem rule. |
| M01 ack round-trip | deferred | Assert the action disappears after a roster with unread false. |
| M02 V2 file | deferred | Move row-action tests to the list suite. |
| M03 summary/order | deferred | Pick one activity encoding. |
| M04 parent index | deferred | Reuse or justify. |
| M05 disclosure lifetime | deferred | State or derive from route. |
| M06 header tree | deferred | State unchanged. |
| M07 familyHasActive | deferred | Define interrupted/missing/refused. |
| M08 archived root summary | deferred | Decide counting. |
| M09 parentLabel | deferred | Decide vs sessionHeading. |
| M10 existing tests | deferred | Name rewrites/deletions. |
| M11 removal list | deferred | Add missing symbols. |
| M12 new_once | deferred | State counted arms. |
| M13 reveal effect order | deferred | Name treeReady and render-time read. |
| M14 double call | deferred | Name the test and refusal surface. |
| M15 schedule marker | deferred | Keep marker; remove only child rows. |
| M16 DoD probes | deferred | Name assertions. |
| N01-N08 | deferred | Editorial. |

## Next decision

Three cycles have failed. The design is getting smaller but not converging on a buildable contract.
The user decides whether to split the feature into smaller designs, run another targeted cycle, or
stop.
