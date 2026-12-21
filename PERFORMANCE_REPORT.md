# Discovery simulator

Run `npx tsx scripts/v3/benchmark.ts`. These measurements use an in-process synthetic GitHub Search response on one development host. RSS is cumulative process memory at each sample. JSON bytes refer to the search candidates, before certificate or package inspection.

| Candidates | Simulated API requests | Wall time | Candidate JSON | Process RSS |
| ---: | ---: | ---: | ---: | ---: |
| 100 | 1 | 1 ms | 10,173 B | 76 MB |
| 1,000 | 10 | 1 ms | 104,344 B | 77 MB |
| 10,000 | 127 | 10 ms | 1,064,045 B | 83 MB |
| 100,000 | 1,151 | 101 ms | 10,841,046 B | 144 MB |

Cold search performs one query per visited interval plus page requests, with bounded total requests. Candidate memory is linear and numeric-ID sorting is O(n log n). Cold certificate and file verification adds requests per repository and uncached tree/blob, and would dominate wall time. The benchmark excludes HTTP delay, authentication, rate limiting, OpenPGP and browser rendering. Incremental refresh and browser scale were not measured for v3. At high volume, add durable partitions, lagged/partial refresh, rate-budget checkpoints and segmented index delivery before committing to a refresh SLA.
