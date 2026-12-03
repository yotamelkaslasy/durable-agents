# Schedules

The host-wide catalog and manual creation feature, composed by the [schedule routes](../../routes/dashboard/schedule/README.md). Host task facts come only from `useClient()` and its committed schedule feed; the feature never owns a second task catalog, transport, or next-occurrence calculator. [UI](./ui/README.md) owns the catalog, read-only details, and explicit-destination seven-kind form.

## Local creation protocol

`creation-draft-store.ts` uses `createAppStore` and the checked client-store helpers with session mode under `da-schedule-creation-v1`. Its strict version-1 record contains a monotonically increasing local revision, editable form strings, and either no attempt or a frozen browser `ScheduleCreateInput`. Attempt phases are `unknown` (no task id), or `accepted` / `deleted` (task id required). No host task object is persisted. Hydration occurs in an effect, never during SSR or render. Malformed saved data blocks creation until explicit discard.

Editing increments the revision and acknowledges persistence. Submission validates first, mints one UUID, freezes exact input, increments the revision, and requires checked write/readback before the host call. A failed write retains that same attempt in memory and blocks sending; retries persist and reuse it. Unknown errors and identity conflicts never unlock editing or mint a replacement. Only the app seam classifier may identify a proven refusal; acknowledged refusal cleanup retains editable values but removes the attempt.

Recovery looks up the frozen id first. `not_found` permits retrying the same request, not declaring another in-flight request refused. `found` and `deleted` clear local data only through an acknowledged empty-record write. Failed cleanup keeps the frozen identity and terminal phase for reconciliation; stale browser data remains safe to replay. Cleanup and navigation require the still-selected UUID and revision. Unmount and explicit discard fence late responses. Discard does not undo an already accepted host write. The guarantee covers same-tab reload and copied frozen records, not a closed tab or later browser eviction.

`use-schedule-creation.ts` owns requests, response correlation, busy fencing and navigation. Storage access remains inside client-store, and creation/lookup go only through the app client.

## Verification

Co-located tests cover local strict decoding and checked persistence, exact frozen recovery, unknown outcomes, refusal/conflict classification, stale cleanup, every timing branch, explicit destinations, catalog ordering, committed details and route/header navigation. The real host/Chord suites own durable creation deduplication; mocked UI tests do not claim host acceptance evidence.
