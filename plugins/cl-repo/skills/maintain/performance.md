# Runtime performance

Measure first. A finding without a measurement is a hypothesis: the report lists it as expected, not measured.

1. **Workload.** Pick the paths that matter: a benchmark the repository has, the entry points and commands its README and tests use most, or the user's named problem. Without a representative workload, say so and report candidates only.
2. **Measure.** The repository's own benchmarks first. Else time the workload after one warm-up run, at least 5 runs, and record the median and the spread. Find where the time goes with the stack's profiler (`node --cpu-prof --cpu-prof-dir <scratch folder>`, `python -m cProfile -o <scratch file>`, `perf record -o <scratch file>` on Linux), its output outside the repository so the tree stays clean. Memory: the peak resident size (`/usr/bin/time -v` on Linux, `-l` on macOS) or a heap snapshot. Store the workload's name (not its command line), runs, median and spread as a `baseline` entry ([knowledge.md](knowledge.md)).
3. **Find,** in the measured hot spots only: complexity worse than the data needs, the same work repeated in a loop (parsing, serialization, file reads, queries: N+1), unbatched calls, blocking calls on a hot or async path, unbounded caches, queues or buffers, startup work that could wait, logging on a hot path.
4. **Change** one cause at a time. Caching, concurrency or unsafe code come with their trade-off written in the finding: invalidation, ordering, memory. After the change, rerun the same measurement. The report gives both numbers with their spread; a gain inside the spread is no gain.

A cause that stays unclear after profiling goes to a diagnosis skill, when installed.
