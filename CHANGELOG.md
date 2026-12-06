# Changelog

## [0.16.0](https://github.com/CedarLoom/cedarloom/compare/cedarloom-v0.15.0...cedarloom-v0.16.0) (2026-12-06)


### ⚠ BREAKING CHANGES

* **cl-orchestration:** remove the per-project worker cap ([#642](https://github.com/CedarLoom/cedarloom/issues/642))

### Features

* **cl-monitor:** usage report of tools, skills and subagents from Claude Code transcripts ([#647](https://github.com/CedarLoom/cedarloom/issues/647)) ([4cb5bd5](https://github.com/CedarLoom/cedarloom/commit/4cb5bd50f85f00f85350f9f2866c8f9bb9abcae8))
* **cl-orchestration:** pause a watched repository, and status, list and poll for the watcher ([#632](https://github.com/CedarLoom/cedarloom/issues/632)) ([9039026](https://github.com/CedarLoom/cedarloom/commit/9039026a16773c89bb21ba6a2426d914031b8b48))
* **cl-orchestration:** remove the per-project worker cap ([#642](https://github.com/CedarLoom/cedarloom/issues/642)) ([cac9ddb](https://github.com/CedarLoom/cedarloom/commit/cac9ddbcd45a1020989c6db8114d6ec55dc6f953))
* **cl-orchestration:** the assistant skill reports status, files issues and starts work on the owner's word ([#636](https://github.com/CedarLoom/cedarloom/issues/636)) ([62e72f9](https://github.com/CedarLoom/cedarloom/commit/62e72f9366867763d8264eb45d4d5f958710fdf1))
* **cli:** the cedarloom command for the watcher and the machine config, published to npm ([#633](https://github.com/CedarLoom/cedarloom/issues/633)) ([cd4f3b4](https://github.com/CedarLoom/cedarloom/commit/cd4f3b4ac49006e8be7512c6efaf5ffdb4af8fef))


### Bug Fixes

* **cl-herdr:** count panes inside the worktree as the worker's ([#643](https://github.com/CedarLoom/cedarloom/issues/643)) ([c6b9c00](https://github.com/CedarLoom/cedarloom/commit/c6b9c0043a477644d26cdd2050131b2eccacfeae))
* **cl-orchestration:** list shows a job that waits for an answer ([#640](https://github.com/CedarLoom/cedarloom/issues/640)) ([0a94e80](https://github.com/CedarLoom/cedarloom/commit/0a94e8028cf46ddfd19171fa3b66f588821556b9))
* **cl-orchestration:** poll reads ready issues at once ([#637](https://github.com/CedarLoom/cedarloom/issues/637)) ([168bafc](https://github.com/CedarLoom/cedarloom/commit/168bafc38cbcaf32cc5294191cf626164007313d))
* **cl-repo:** setup's ruleset detection and texts from the [#625](https://github.com/CedarLoom/cedarloom/issues/625) review ([#641](https://github.com/CedarLoom/cedarloom/issues/641)) ([8541632](https://github.com/CedarLoom/cedarloom/commit/8541632e705486242be394fcea13a3d7d918a958))
* **cl-workflow:** the GitHub guard lets help calls through and sees options before the subcommand ([#651](https://github.com/CedarLoom/cedarloom/issues/651)) ([e0633ce](https://github.com/CedarLoom/cedarloom/commit/e0633cec985f98e536096e7660622943c3aeeaa6))
* **site:** link repository files at the release tag ([#644](https://github.com/CedarLoom/cedarloom/issues/644)) ([d614f5f](https://github.com/CedarLoom/cedarloom/commit/d614f5f87361341161a9033ebbebff74a629c7a3))

## [0.15.0](https://github.com/CedarLoom/cedarloom/compare/cedarloom-v0.14.0...cedarloom-v0.15.0) (2026-12-06)


### ⚠ BREAKING CHANGES

* **cl-repo:** setup writes the CedarLoom configs and offers the rest ([#625](https://github.com/CedarLoom/cedarloom/issues/625))

### Features

* **cl-orchestration:** run weekly maintain and backlog audits at unattended level c ([#626](https://github.com/CedarLoom/cedarloom/issues/626)) ([b59bf2f](https://github.com/CedarLoom/cedarloom/commit/b59bf2f0e38892b09126bce394f313de54c2fe0e))
* **cl-orchestration:** wake the watcher early on pull request events ([#630](https://github.com/CedarLoom/cedarloom/issues/630)) ([1bb4d55](https://github.com/CedarLoom/cedarloom/commit/1bb4d557edecb14a17549e5eed7a063fd060f099))
* **cl-repo:** setup writes the CedarLoom configs and offers the rest ([#625](https://github.com/CedarLoom/cedarloom/issues/625)) ([d77b1a4](https://github.com/CedarLoom/cedarloom/commit/d77b1a4886433515e0553519f7a4514173553e06))
* **cl-repo:** the weekly backlog run reads trusted text only ([#629](https://github.com/CedarLoom/cedarloom/issues/629)) ([ae266e5](https://github.com/CedarLoom/cedarloom/commit/ae266e5f139ed6ec8a9b85b45d3c18a0f2172ed0))

## [0.14.0](https://github.com/CedarLoom/cedarloom/compare/cedarloom-v0.13.0...cedarloom-v0.14.0) (2026-12-05)


### ⚠ BREAKING CHANGES

* move the runtime adapters into the monorepo ([#618](https://github.com/CedarLoom/cedarloom/issues/618))

### Features

* **cl-orchestration:** start a coordinator for ready issues at unattended level b ([#619](https://github.com/CedarLoom/cedarloom/issues/619)) ([9a0359d](https://github.com/CedarLoom/cedarloom/commit/9a0359d84582884313b001bc8ac89dba323cf938))
* move the runtime adapters into the monorepo ([#618](https://github.com/CedarLoom/cedarloom/issues/618)) ([6f75e19](https://github.com/CedarLoom/cedarloom/commit/6f75e19cebab73792163ec1db67a158c50fd096d))
