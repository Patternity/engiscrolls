# Discovery

Repository Search uses `topic:ngiscroll is:public`. Community projects retain `engiscrolls` and `engiscroll-*`. GitHub caps search at 1,000 results per query and may return incomplete windows. The scanner divides inclusive creation intervals by seconds, paginates at 100 and deduplicates on repository ID. Single-timestamp overflow, count drift, quota errors and exhausted budgets yield partial status. Search completeness describes the observed snapshot, subject to GitHub indexing delay.

Repository discovery resolves stable numeric identity and default branch to an exact tip, checks certificate slots and validates candidate authority. Its lightweight output has no document bodies. The scanner is serial to bound concurrency, with bounded retries for transient statuses. Unavailable sources produce diagnostics and never revoke a certificate.

An unchanged tip can reuse already verified presentation metadata after
certificate and trust checks. A failed search must not erase the previous
Pages deployment. Absence from the search snapshot cannot establish a
deletion, transfer or revocation; explicit signed trust decisions govern
the latter.

The RC refresh command checks ETags, stores source-tip/card checkpoints
locally under an exclusive lock, and resumes interrupted verification
for the same discovery set and trust snapshot. Every certificate's
authority is checked on a fresh refresh even if its presentation metadata
is cached. Incomplete searches and unavailable source calls fail the
build, keeping the previous Pages deployment. A completed full scan can
drop sources no longer returned by GitHub. Since indexing can lag, that
observation is not a revocation. Trusted expiry still applies to the
last published index.
