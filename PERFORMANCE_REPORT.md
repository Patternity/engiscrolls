# Discovery simulator

Run `npx tsx scripts/v3/benchmark.ts`. These measurements use an in-process synthetic GitHub Search response on one development host. RSS is cumulative process memory at each sample. JSON bytes refer to the search candidates, before certificate or package inspection.

| Candidates | Simulated API requests | Wall time | Candidate JSON | Process RSS |
| ---: | ---: | ---: | ---: | ---: |
| 100 | 1 | 1 ms | 10,173 B | 76 MB |
| 1,000 | 10 | 1 ms | 104,344 B | 77 MB |
| 10,000 | 127 | 10 ms | 1,064,045 B | 83 MB |
| 100,000 | 1,151 | 101 ms | 10,841,046 B | 144 MB |

Cold search performs one query per visited interval plus page requests, with bounded total requests. Candidate memory is linear and numeric-ID sorting is O(n log n). Cold certificate and file verification adds requests per repository and uncached tree/blob, and would dominate wall time. The benchmark excludes HTTP delay, authentication, rate limiting, OpenPGP and browser rendering. Incremental refresh and browser scale were not measured for v3. At high volume, add durable partitions, lagged/partial refresh, rate-budget checkpoints and segmented index delivery before committing to a refresh SLA.

## Certificate and catalog benchmark

`npx tsx scripts/v3/benchmark-chain.ts` issued and verified a distinct
synthetic OpenPGP certificate per repository, then projected, searched
and sorted the resulting catalog. Candidate search remained simulated.
Source blob reads and physical browser/network costs are not included.

| Records | Cumulative issuing | Cumulative verification | Catalog merge/filter/sort | Index JSON | RSS |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 100 | 48 ms | 85 ms | 1 ms | 74 KB | 119 MB |
| 1,000 | 331 ms | 637 ms | 6 ms | 748 KB | 144 MB |
| 10,000 | 2,638 ms | 5,291 ms | 44 ms | 7.54 MB | 164 MB |
| 100,000 | 26,036 ms | 53,095 ms | 501 ms | 76.0 MB | 478 MB |

The production builder shards indexes above 1,000 rows. Requests are
bounded to four concurrent shards. A search across the complete index
still requires all card metadata and the associated browser memory.
Sharding alone does not provide sublinear client search.
