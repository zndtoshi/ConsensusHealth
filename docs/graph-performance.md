# Graph performance measurements

These are **local comparisons**, not production latency promises. Both sides used production builds, the same disposable Postgres data, and headless Chromium. The original was `93c5f5d`. The sample contained 320 Coin freeze responses, 776 BIP110 rows including seeds, and 38 BIP448 responses. No production writes were needed.

| Measure | Desktop, before → after | Mobile emulation, before → after |
| --- | --- | --- |
| Coin freeze cold: first portrait | 1.48 → 1.26 s | 3.02 → 2.92 s |
| Cold: 160 distinct portraits painted | 2.67 → 2.91 s | 9.34 → 8.54 s |
| Warm: first portrait | 0.62 → 0.70 s | 1.53 → 1.61 s |
| Warm: 160 distinct portraits painted | 0.83 → 1.64 s | 2.26 → 6.02 s |
| BIP110 → Coin freeze: first destination portrait | 1.24 → 1.85 s | 2.75 → 2.00 s |
| BIP110 → BIP448: first destination portrait | 1.75 → 1.50 s | 7.39 → 0.72 s |
| BIP110 zoom: 95th-percentile frame gap | 3.32 → 0.60 s (wheel) | 3.38 → 0.57 s (pinch) |

The cold desktop portrait payload was **12.31 MB → 0.43 MB** for all 320 portraits (encoded response bodies, decimal MB). The repeat load served the new portraits from browser cache; less network traffic does not imply instant decoding or painting. Dense BIP110 benefited most from gesture reuse. Coin freeze mobile pan was a counterexample: its sampled frame gap rose from 0.37 to 0.62 s. Desktop travel to Coin freeze also took longer in the sample, even though the React shell committed 5 times rather than 22.

A second set of travel runs illustrates the variance: desktop BIP110 → Coin freeze was 1.52 → 0.95 s, the opposite direction to the first pair. Mobile Coin freeze was 2.69 → 2.02 s and mobile BIP448 was 3.84 → 1.22 s. Desktop Coin freeze does not show a consistent regression or speedup across those runs.

Two small follow-up probes did not isolate a fix for warm mobile fill. Allowing the thumbnail request queue to advance without waiting for decode gave 4.76–4.78 s to half the portraits, versus 4.39–5.86 s for the unchanged build. Priming 72 thumbnails instead of 24 at default fit reached half sooner on cold load but took 4.40–5.14 s warm. Neither experimental setting was shipped on this evidence.

The selection cache is not a blanket reduction in work. In a clock-controlled 300-portrait animation it reduced actual portrait draws, including building the cache, from 25,800 to 23,181; on the BIP110 seed fixture the reduction was 9,966 to 9,808. In a separate throttled five-selection benchmark, total desktop BIP110 elapsed time fell from 63.0 to 8.7 s across **all** changes, while desktop Coin freeze rose from 4.1 to 5.8 s. These are complete sequences, not the latency of a single click. Most of the BIP110 gain predates the selection cache.

## How to interpret or repeat the comparisons

- Use a fresh browser context for cold startup, then navigate to the same route in the **same** context for warm startup. The startup results above are medians of three cold/warm pairs. Desktop: 1280×800, DPR 1, CPU 2× slowdown, 35 ms latency, 6 MB/s download. Mobile: 390×844, DPR 3, CPU 4× slowdown, 150 ms latency, 1.6 MB/s download.
- Count a portrait only when the main visible graph canvas draws an actual loaded image. Do not count placeholder images, an offscreen snapshot, canvas creation, or API completion. The 160th distinct portrait is a visual completeness measure, **not** a time-to-interactive claim.
- For travel, start on BIP110 and measure from activating a destination option to actual portraits of that destination on its route. Use the proposal ID or route, not the heading text. Treat these individual travel samples as directional.
- For camera profiling use the same input sequence and software renderer on both builds (CPU 4× slowdown here). Include offscreen work when counting portrait draws. A gesture frame is not a completed redraw; also verify the anchored world point, sharp settled frame, captions, badge hit targets and focused avatar.
- For selection, verify the handle after every activation. Compare the cached pass to a replay with **the same** background, timestamp and poses: separate screenshots can differ solely because halos breathe. Include the cost of building the cached runs; rapid switches do not always benefit.

The initial live measurements (5.69 s cold desktop and 9.48 s mobile to the first portrait) used a different origin and dataset. Subtracting the local after times from those measurements would overstate the production improvement.
