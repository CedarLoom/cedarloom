# Changelog

## [0.14.0](https://github.com/CedarLoom/cedarloom/compare/cedarloom-repo-v0.13.0...cedarloom-repo-v0.14.0) (2026-12-05)


### Miscellaneous Chores

* **cedarloom-repo:** Synchronize cedarloom plugins versions

## [0.13.0](https://github.com/CedarLoom/cedarloom/compare/cedarloom-repo-v0.12.0...cedarloom-repo-v0.13.0) (2026-12-05)


### Miscellaneous Chores

* **cedarloom-repo:** Synchronize cedarloom plugins versions

## [0.12.0](https://github.com/CedarLoom/cedarloom/compare/cedarloom-repo-v0.11.0...cedarloom-repo-v0.12.0) (2026-12-05)


### ⚠ BREAKING CHANGES

* **cl-orchestration:** retire the project bots and slim the coordinator ([#613](https://github.com/CedarLoom/cedarloom/issues/613))

### Features

* **cl-orchestration:** retire the project bots and slim the coordinator ([#613](https://github.com/CedarLoom/cedarloom/issues/613)) ([60a4820](https://github.com/CedarLoom/cedarloom/commit/60a482082b7b845a78db473479f754fcae453619))

## [0.11.0](https://github.com/CedarLoom/cedarloom/compare/cedarloom-repo-v0.10.0...cedarloom-repo-v0.11.0) (2026-12-05)


### Miscellaneous Chores

* **cedarloom-repo:** Synchronize cedarloom plugins versions

## [0.10.0](https://github.com/CedarLoom/cedarloom/compare/cedarloom-repo-v0.9.0...cedarloom-repo-v0.10.0) (2026-12-05)


### Miscellaneous Chores

* **cedarloom-repo:** Synchronize cedarloom plugins versions

## [0.9.0](https://github.com/CedarLoom/cedarloom/compare/cedarloom-repo-v0.8.0...cedarloom-repo-v0.9.0) (2026-12-05)


### ⚠ BREAKING CHANGES

* **cl-rules:** rename cl-skills to cl-rules ([#574](https://github.com/CedarLoom/cedarloom/issues/574))
* **cl-workflow:** resolve models over the machine config and a local repo config ([#575](https://github.com/CedarLoom/cedarloom/issues/575))

### Features

* **cl-rules:** rename cl-skills to cl-rules ([#574](https://github.com/CedarLoom/cedarloom/issues/574)) ([caf9bbb](https://github.com/CedarLoom/cedarloom/commit/caf9bbb93e4d921d4a14c46dfca3dc762db5e5b1))
* **cl-workflow:** resolve models over the machine config and a local repo config ([#575](https://github.com/CedarLoom/cedarloom/issues/575)) ([e24e25c](https://github.com/CedarLoom/cedarloom/commit/e24e25c244b82acd12b74d7c9ea292c370343915))

## [0.8.0](https://github.com/CedarLoom/cedarloom/compare/cedarloom-repo-v0.7.0...cedarloom-repo-v0.8.0) (2026-12-05)


### ⚠ BREAKING CHANGES

* **cl-workflow:** pick the flow by risk class and shrink the workflow skill ([#573](https://github.com/CedarLoom/cedarloom/issues/573))
* **cl-workflow:** replace the role and dispatch guards with one small guard ([#570](https://github.com/CedarLoom/cedarloom/issues/570))
* **cl-workflow:** remove the full, dev, lite and digest skills and the generic skills ([#569](https://github.com/CedarLoom/cedarloom/issues/569))
* **cl-skills:** add the working rules at session start only ([#565](https://github.com/CedarLoom/cedarloom/issues/565))
* **cl-repo:** harden the git calls, terminal output and ledger writes of the repo scripts ([#561](https://github.com/CedarLoom/cedarloom/issues/561))

### Features

* **cl-monitor:** add the opt-in mishap log plugin ([#572](https://github.com/CedarLoom/cedarloom/issues/572)) ([cb10f85](https://github.com/CedarLoom/cedarloom/commit/cb10f859cad11b9b18ae0f54e7f12633bd64b1da))
* **cl-skills:** add the working rules at session start only ([#565](https://github.com/CedarLoom/cedarloom/issues/565)) ([5b372be](https://github.com/CedarLoom/cedarloom/commit/5b372be578829b3376e415a7b09407eb04ab0d17))
* **cl-skills:** shorten the working rules from 9.7 KB to 6.3 KB ([#567](https://github.com/CedarLoom/cedarloom/issues/567)) ([cc3dd6b](https://github.com/CedarLoom/cedarloom/commit/cc3dd6b601c115673622faba36ac77463ebe668b))
* **cl-workflow:** pick the flow by risk class and shrink the workflow skill ([#573](https://github.com/CedarLoom/cedarloom/issues/573)) ([c582383](https://github.com/CedarLoom/cedarloom/commit/c5823833b4e089dfd590b0f8487fa9f27f33aa78))
* **cl-workflow:** remove the full, dev, lite and digest skills and the generic skills ([#569](https://github.com/CedarLoom/cedarloom/issues/569)) ([f7196cf](https://github.com/CedarLoom/cedarloom/commit/f7196cf6ffde634e67944c57725ea1e8de0dc142))
* **cl-workflow:** replace the role and dispatch guards with one small guard ([#570](https://github.com/CedarLoom/cedarloom/issues/570)) ([0e26f25](https://github.com/CedarLoom/cedarloom/commit/0e26f259f0629006c67e841575e9c5bd134c3aaf))


### Bug Fixes

* **cl-orchestration:** fill the docs/agents/bots.md copy correctly ([#554](https://github.com/CedarLoom/cedarloom/issues/554)) ([c2a8a88](https://github.com/CedarLoom/cedarloom/commit/c2a8a88b648eab92f96349742a98f8ed05f596fa))
* **cl-repo:** harden the git calls, terminal output and ledger writes of the repo scripts ([#561](https://github.com/CedarLoom/cedarloom/issues/561)) ([f06ca39](https://github.com/CedarLoom/cedarloom/commit/f06ca392992b68066d8aa4955e237ef5582039f8))

## [0.7.0](https://github.com/CedarLoom/cedarloom/compare/cedarloom-repo-v0.6.0...cedarloom-repo-v0.7.0) (2026-12-04)


### ⚠ BREAKING CHANGES

* **cl-orchestration:** land ready pull requests in parallel and start bot runs on events ([#525](https://github.com/CedarLoom/cedarloom/issues/525))

### Features

* **cl-orchestration:** land ready pull requests in parallel and start bot runs on events ([#525](https://github.com/CedarLoom/cedarloom/issues/525)) ([6fefab5](https://github.com/CedarLoom/cedarloom/commit/6fefab5d181fae5fc0fb93d8121a9e922b08d3fb))
* **cl-repo:** backlog skill for evidence-based GitHub issue cleanup ([#533](https://github.com/CedarLoom/cedarloom/issues/533)) ([ad0a149](https://github.com/CedarLoom/cedarloom/commit/ad0a1491007328263ce7be1fdabbf6500dd7c752))
* **cl-repo:** maintain runs full, incremental, targeted and audit-only optimization passes ([#530](https://github.com/CedarLoom/cedarloom/issues/530)) ([92555a8](https://github.com/CedarLoom/cedarloom/commit/92555a80e87e082fc0c2662b7b7dcecb2c0aba0a))

## [0.6.0](https://github.com/CedarLoom/cedarloom/compare/cedarloom-repo-v0.5.0...cedarloom-repo-v0.6.0) (2026-12-03)


### Features

* **cl-repo:** ask the setup policy questions as presets ([#438](https://github.com/CedarLoom/cedarloom/issues/438)) ([a3911ab](https://github.com/CedarLoom/cedarloom/commit/a3911abfa296d4892d7330b30156924312acbbbe))
* **cl-repo:** propose a CODEOWNERS file of the owner-only paths at setup ([#457](https://github.com/CedarLoom/cedarloom/issues/457)) ([48e3148](https://github.com/CedarLoom/cedarloom/commit/48e3148a615fdd4af8588c07e577bf1e78391c66))
* **cl-repo:** set up releases with the shared npm publish workflow ([#424](https://github.com/CedarLoom/cedarloom/issues/424)) ([734b1c8](https://github.com/CedarLoom/cedarloom/commit/734b1c836ac0470e27fcfb9227be05e132a8a7d9))

## [0.5.0](https://github.com/CedarLoom/cedarloom/compare/cedarloom-repo-v0.4.0...cedarloom-repo-v0.5.0) (2026-12-02)


### ⚠ BREAKING CHANGES

* project bots review, approve and land their own work ([#426](https://github.com/CedarLoom/cedarloom/issues/426))

### Features

* project bots review, approve and land their own work ([#426](https://github.com/CedarLoom/cedarloom/issues/426)) ([9c7c8b9](https://github.com/CedarLoom/cedarloom/commit/9c7c8b93bf185629928ac3432140f44aa7025e8a))

## [0.4.0](https://github.com/CedarLoom/cedarloom/compare/cedarloom-repo-v0.3.0...cedarloom-repo-v0.4.0) (2026-12-02)


### Miscellaneous Chores

* **cedarloom-repo:** Synchronize cedarloom plugins versions

## [0.3.0](https://github.com/CedarLoom/cedarloom/compare/cedarloom-repo-v0.2.0...cedarloom-repo-v0.3.0) (2026-12-02)


### Features

* **cl-repo:** drift lens for the audit skill ([#378](https://github.com/CedarLoom/cedarloom/issues/378)) ([40c1e56](https://github.com/CedarLoom/cedarloom/commit/40c1e56fcde6e44dac88868fd2b35392f0e689b8))

## [0.2.0](https://github.com/CedarLoom/cedarloom/compare/cedarloom-repo-v0.1.0...cedarloom-repo-v0.2.0) (2026-12-01)


### ⚠ BREAKING CHANGES

* deliver the working rules and use their risk classes everywhere ([#373](https://github.com/CedarLoom/cedarloom/issues/373))
* **cl-orchestration:** fold cl-builder into the project bot ([#367](https://github.com/CedarLoom/cedarloom/issues/367))
* **cl-orchestration:** build chats by handoff to cl-builder, review handoff and a red main rule ([#339](https://github.com/CedarLoom/cedarloom/issues/339))
* **cl-orchestration:** refuse a rewritten origin in the policy reader ([#323](https://github.com/CedarLoom/cedarloom/issues/323))
* **cl-repo:** token budgets cap what a session loads, not the sum of all files ([#280](https://github.com/CedarLoom/cedarloom/issues/280))
* the project bot replaces the coordinator run ([#273](https://github.com/CedarLoom/cedarloom/issues/273))
* **cl-workflow:** verify by running, guarded checks and a draft-first route ([#223](https://github.com/CedarLoom/cedarloom/issues/223))
* license under MIT ([#218](https://github.com/CedarLoom/cedarloom/issues/218))
* the coordinator reads its policy from `cedarloom.json` at the repository root (`schemaVersion` 3, with `$schema` set to `https://cedarloom.github.io/cedarloom/schema/cedarloom.json`).
* require Claude Code 2.1.330 through engines in plugin.json ([#199](https://github.com/CedarLoom/cedarloom/issues/199))
* **cl-orchestration:** remove sandbox support ([#152](https://github.com/CedarLoom/cedarloom/issues/152))
* remove retired skills and legacy paths ([#137](https://github.com/CedarLoom/cedarloom/issues/137))

### Features

* cedarloom.json replaces the policy file ([#209](https://github.com/CedarLoom/cedarloom/issues/209)) ([0fa35d5](https://github.com/CedarLoom/cedarloom/commit/0fa35d538bc3877c120b53619dbf3527e31b6890))
* **cl-orchestration:** build chats by handoff to cl-builder, review handoff and a red main rule ([#339](https://github.com/CedarLoom/cedarloom/issues/339)) ([2f30a3c](https://github.com/CedarLoom/cedarloom/commit/2f30a3c655ee214179a3d10fa5ad380872b00d29))
* **cl-orchestration:** builder, reviewer and maintain role bots ([#116](https://github.com/CedarLoom/cedarloom/issues/116)) ([07eccfd](https://github.com/CedarLoom/cedarloom/commit/07eccfd755f8f33fec95c85418e217c189698faa))
* **cl-orchestration:** fold cl-builder into the project bot ([#367](https://github.com/CedarLoom/cedarloom/issues/367)) ([0c97863](https://github.com/CedarLoom/cedarloom/commit/0c97863d4fa696342df797390086ac87a57b0631))
* **cl-orchestration:** one bot per development stage in setup ([#80](https://github.com/CedarLoom/cedarloom/issues/80)) ([be7311b](https://github.com/CedarLoom/cedarloom/commit/be7311b4bd060edb68a722c430cbe68678fddb98))
* **cl-orchestration:** planner bot with owner-approved goal cards pinned by hash ([#333](https://github.com/CedarLoom/cedarloom/issues/333)) ([ea659b9](https://github.com/CedarLoom/cedarloom/commit/ea659b95639922f325327fbd67f94f7c290ba233))
* **cl-orchestration:** remove sandbox support ([#152](https://github.com/CedarLoom/cedarloom/issues/152)) ([82816b8](https://github.com/CedarLoom/cedarloom/commit/82816b875168eafffed1ae827470692d7d055f1a))
* **cl-orchestration:** shared role bots for all repositories, with a host-wide run limit ([#125](https://github.com/CedarLoom/cedarloom/issues/125)) ([fd6f534](https://github.com/CedarLoom/cedarloom/commit/fd6f534daecfb81e91ed3e3a6b776b7a91834c07))
* **cl-repo:** knowledge base script ([#236](https://github.com/CedarLoom/cedarloom/issues/236)) ([1f907f0](https://github.com/CedarLoom/cedarloom/commit/1f907f0f60c92596d551a954b342875eaf3febc7))
* **cl-repo:** maintain dependency pass with grouping and changelog check ([#183](https://github.com/CedarLoom/cedarloom/issues/183)) ([7405e20](https://github.com/CedarLoom/cedarloom/commit/7405e2088a20e3f9682d9e64131f187878f2d490))
* **cl-repo:** owner question, attribution and reference rules in the project rules block ([#370](https://github.com/CedarLoom/cedarloom/issues/370)) ([d086bf5](https://github.com/CedarLoom/cedarloom/commit/d086bf58a79a3a88b18ec9b2ee0c47b7b609857e))
* **cl-repo:** token budgets cap what a session loads, not the sum of all files ([#280](https://github.com/CedarLoom/cedarloom/issues/280)) ([39c67ac](https://github.com/CedarLoom/cedarloom/commit/39c67acab138b19778016e96f97af02565863b0a))
* **cl-workflow:** /cl-workflow:lite for one-sentence changes ([#113](https://github.com/CedarLoom/cedarloom/issues/113)) ([17f549c](https://github.com/CedarLoom/cedarloom/commit/17f549c7e2270e7952098e2529b9dfd5d8df242c))
* **cl-workflow:** maintainability rule for agents and reviews ([#79](https://github.com/CedarLoom/cedarloom/issues/79)) ([eb01f35](https://github.com/CedarLoom/cedarloom/commit/eb01f359aba0fabae558ed053a19afc63d6c90f1))
* **cl-workflow:** verify by running, guarded checks and a draft-first route ([#223](https://github.com/CedarLoom/cedarloom/issues/223)) ([79cc393](https://github.com/CedarLoom/cedarloom/commit/79cc3934caf449ef896236fefd37178bd8753e18))
* **debloat:** cap always-loaded instruction text separately from the total ([#46](https://github.com/CedarLoom/cedarloom/issues/46)) ([6bef4e8](https://github.com/CedarLoom/cedarloom/commit/6bef4e8c1ee722f5da6e0f9eabac2400e0a7fbef))
* deliver the working rules and use their risk classes everywhere ([#373](https://github.com/CedarLoom/cedarloom/issues/373)) ([9ab7df2](https://github.com/CedarLoom/cedarloom/commit/9ab7df21913dd3ff7fceff2a9bbf90035f69220c))
* remove retired skills and legacy paths ([#137](https://github.com/CedarLoom/cedarloom/issues/137)) ([2a0727c](https://github.com/CedarLoom/cedarloom/commit/2a0727c3228fcb3a6a7889c09686f5e68139e6fd))
* require Claude Code 2.1.330 through engines in plugin.json ([#199](https://github.com/CedarLoom/cedarloom/issues/199)) ([82cb662](https://github.com/CedarLoom/cedarloom/commit/82cb662f0e7f1408375fae3002dc2ad213de5c7f))
* **setup:** add a Bots step for the project bot and its role bots ([#39](https://github.com/CedarLoom/cedarloom/issues/39)) ([aa6d872](https://github.com/CedarLoom/cedarloom/commit/aa6d872bd6b4f2cc990e466e5f209914960605be))


### Bug Fixes

* **cl-orchestration:** refuse a rewritten origin in the policy reader ([#323](https://github.com/CedarLoom/cedarloom/issues/323)) ([6bfb04d](https://github.com/CedarLoom/cedarloom/commit/6bfb04ddbe500bb66ef8cb9a892b0068bbf7b9f5))
* **cl-repo:** a protect entry with a ./ path guards a cut, with tests for cut planning and apply ([#306](https://github.com/CedarLoom/cedarloom/issues/306)) ([f586f36](https://github.com/CedarLoom/cedarloom/commit/f586f369c9fcdc9709075097a897b8f4fce72498))
* **cl-repo:** check imports against the repository file list and reject a null budget ([#53](https://github.com/CedarLoom/cedarloom/issues/53)) ([17aacb0](https://github.com/CedarLoom/cedarloom/commit/17aacb095e243b6ccd7607c6dbaa1a6d3612388e))
* **cl-repo:** grade the rules block eval with a judge instead of keywords ([#322](https://github.com/CedarLoom/cedarloom/issues/322)) ([718d5a0](https://github.com/CedarLoom/cedarloom/commit/718d5a0eab0906a48c2039a947122a9fe21f0415))
* **cl-repo:** knowledge base drops an entry whose proof file is gone ([#320](https://github.com/CedarLoom/cedarloom/issues/320)) ([d03a7b2](https://github.com/CedarLoom/cedarloom/commit/d03a7b27b2ce525a4137fc9733fc8b07de0a227f))
* **cl-repo:** validate file caps and drop GIT_* variables in token-budget ([#61](https://github.com/CedarLoom/cedarloom/issues/61)) ([95b0f46](https://github.com/CedarLoom/cedarloom/commit/95b0f467819ba7725e82e2e509db2dc5d5aa7ba0))
* **cl-workflow:** agent links via CLAUDE_PLUGIN_ROOT, recheck without review skills ([#371](https://github.com/CedarLoom/cedarloom/issues/371)) ([f4e666a](https://github.com/CedarLoom/cedarloom/commit/f4e666ad950760ba10fceebffc151b7e0cb69638))
* close lint, boundary and skill text gaps; document bare skill names ([#363](https://github.com/CedarLoom/cedarloom/issues/363)) ([91d8b85](https://github.com/CedarLoom/cedarloom/commit/91d8b8576518fb54efdc47d2482b5170faa3710f))
* **evals:** graders that pass wrong answers or fail right ones in cl-repo and cl-workflow ([#324](https://github.com/CedarLoom/cedarloom/issues/324)) ([4717d89](https://github.com/CedarLoom/cedarloom/commit/4717d89fc3a4b912834a89ca79644729c1489ed3))
* read classifyAllShell as a boolean, run the audit live script on macOS, clear GIT_SSH_COMMAND in the policy test ([#240](https://github.com/CedarLoom/cedarloom/issues/240)) ([0030c42](https://github.com/CedarLoom/cedarloom/commit/0030c42d34c6533b3106f799487bd9b94c00af14))
* refuse a CedarLoom label as startLabel, setup asks about never-run commands and deploys ([#242](https://github.com/CedarLoom/cedarloom/issues/242)) ([ade8a36](https://github.com/CedarLoom/cedarloom/commit/ade8a3618ae0bef714552cdd1c94ef1c19ab22d4))


### Documentation

* the project bot replaces the coordinator run ([#273](https://github.com/CedarLoom/cedarloom/issues/273)) ([b80fe06](https://github.com/CedarLoom/cedarloom/commit/b80fe06ea8387e68ae885b591e4aa6ef521d3148))


### Miscellaneous Chores

* license under MIT ([#218](https://github.com/CedarLoom/cedarloom/issues/218)) ([46501fd](https://github.com/CedarLoom/cedarloom/commit/46501fd63576057b4c28aba8be7b21cb375fd14d))

## 0.1.0 (2026-11-18)


### Features

* initial commit, CedarLoom Claude Code plugins ([3f806a2](https://github.com/CedarLoom/cedarloom/commit/3f806a2e00f17e60ce81488a4a2f55ed73834220))
