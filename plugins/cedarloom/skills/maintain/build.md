# Build, tooling and CI

1. **Measure.** Install time, clean and incremental build time, and per CI job its duration and failure rate over the last runs on the default branch (`gh run list --branch <default branch> --limit 10 --json databaseId,conclusion,createdAt,updatedAt`, then `gh run view <id> --json jobs`).
2. **Find:**
   - jobs that repeat each other's work, or wait on a job they do not need;
   - a dependency or build cache that is missing or never hit;
   - steps that install what the image already holds;
   - a check that runs on every change though only some paths need it;
   - scripts, tasks and config nobody calls (search each name);
   - config that can drift: two lint configs, two pins of one tool;
   - local commands that differ from what CI runs.
3. **Keep** every quality gate, security check and platform of the matrix. A faster pipeline that skips validation is no finding. A path filter is a finding only when it cannot skip a change the check covers.

Each finding gives the time it saves per run, measured or expected. A change to CI files follows the repository's rules for them, which may reserve them to the owner.
