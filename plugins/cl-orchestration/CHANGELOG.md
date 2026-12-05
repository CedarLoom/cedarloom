# Changelog

## [0.14.0](https://github.com/CedarLoom/cedarloom/compare/cedarloom-orchestration-v0.13.0...cedarloom-orchestration-v0.14.0) (2026-12-05)


### ⚠ BREAKING CHANGES

* move the runtime adapters into the monorepo ([#618](https://github.com/CedarLoom/cedarloom/issues/618))

### Features

* move the runtime adapters into the monorepo ([#618](https://github.com/CedarLoom/cedarloom/issues/618)) ([6f75e19](https://github.com/CedarLoom/cedarloom/commit/6f75e19cebab73792163ec1db67a158c50fd096d))

## [0.13.0](https://github.com/CedarLoom/cedarloom/compare/cedarloom-orchestration-v0.12.0...cedarloom-orchestration-v0.13.0) (2026-12-05)


### ⚠ BREAKING CHANGES

* **cl-orchestration:** choose the workers' runtime, add a terminal runtime and resume on a reply ([#616](https://github.com/CedarLoom/cedarloom/issues/616))

### Features

* **cl-orchestration:** choose the workers' runtime, add a terminal runtime and resume on a reply ([#616](https://github.com/CedarLoom/cedarloom/issues/616)) ([f53340b](https://github.com/CedarLoom/cedarloom/commit/f53340bb21eab9bbd3a6cc86d790d55a99e3e076))

## [0.12.0](https://github.com/CedarLoom/cedarloom/compare/cedarloom-orchestration-v0.11.0...cedarloom-orchestration-v0.12.0) (2026-12-05)


### ⚠ BREAKING CHANGES

* **cl-orchestration:** retire the project bots and slim the coordinator ([#613](https://github.com/CedarLoom/cedarloom/issues/613))

### Features

* **cl-orchestration:** retire the project bots and slim the coordinator ([#613](https://github.com/CedarLoom/cedarloom/issues/613)) ([60a4820](https://github.com/CedarLoom/cedarloom/commit/60a482082b7b845a78db473479f754fcae453619))


### Bug Fixes

* **cl-orchestration:** run watcher workers in a permission mode and file one issue per failed fix job ([#612](https://github.com/CedarLoom/cedarloom/issues/612)) ([b1e8a53](https://github.com/CedarLoom/cedarloom/commit/b1e8a5357cf98c94c251703275d44644690ed4ed))

## [0.11.0](https://github.com/CedarLoom/cedarloom/compare/cedarloom-orchestration-v0.10.0...cedarloom-orchestration-v0.11.0) (2026-12-05)


### Features

* **cl-orchestration:** skip security alerts an open Dependabot PR already fixes ([#595](https://github.com/CedarLoom/cedarloom/issues/595)) ([6445b73](https://github.com/CedarLoom/cedarloom/commit/6445b739c9bfb47e276d12025a256e2c7720376a))
* **cl-orchestration:** watch every repository of chosen owners ([#598](https://github.com/CedarLoom/cedarloom/issues/598)) ([ba11b46](https://github.com/CedarLoom/cedarloom/commit/ba11b4630ece14cd4c1e91ac40889f7128fb0c36))

## [0.10.0](https://github.com/CedarLoom/cedarloom/compare/cedarloom-orchestration-v0.9.0...cedarloom-orchestration-v0.10.0) (2026-12-05)


### Features

* **cl-orchestration:** add the watcher v1, polling open pull requests ([#589](https://github.com/CedarLoom/cedarloom/issues/589)) ([a4ee449](https://github.com/CedarLoom/cedarloom/commit/a4ee44963ef3d78b27dcd70b8e735f6c43130fb6))
* **cl-orchestration:** add the watcher's daily cleanup and security alerts ([#594](https://github.com/CedarLoom/cedarloom/issues/594)) ([bd4549a](https://github.com/CedarLoom/cedarloom/commit/bd4549a8a6672ef3906c380324162c3164e8a497))


### Bug Fixes

* **cl-orchestration:** refuse worker-set git config in the plain adapter ([#593](https://github.com/CedarLoom/cedarloom/issues/593)) ([0061d1d](https://github.com/CedarLoom/cedarloom/commit/0061d1d001d1e9dd2cdcc2088ca1f476e6deb984))

## [0.9.0](https://github.com/CedarLoom/cedarloom/compare/cedarloom-orchestration-v0.8.0...cedarloom-orchestration-v0.9.0) (2026-12-05)


### ⚠ BREAKING CHANGES

* **cl-rules:** rename cl-skills to cl-rules ([#574](https://github.com/CedarLoom/cedarloom/issues/574))
* **cl-workflow:** resolve models over the machine config and a local repo config ([#575](https://github.com/CedarLoom/cedarloom/issues/575))

### Features

* **cl-rules:** rename cl-skills to cl-rules ([#574](https://github.com/CedarLoom/cedarloom/issues/574)) ([caf9bbb](https://github.com/CedarLoom/cedarloom/commit/caf9bbb93e4d921d4a14c46dfca3dc762db5e5b1))
* **cl-workflow:** resolve models over the machine config and a local repo config ([#575](https://github.com/CedarLoom/cedarloom/issues/575)) ([e24e25c](https://github.com/CedarLoom/cedarloom/commit/e24e25c244b82acd12b74d7c9ea292c370343915))

## [0.8.0](https://github.com/CedarLoom/cedarloom/compare/cedarloom-orchestration-v0.7.0...cedarloom-orchestration-v0.8.0) (2026-12-05)


### ⚠ BREAKING CHANGES

* **cl-workflow:** pick the flow by risk class and shrink the workflow skill ([#573](https://github.com/CedarLoom/cedarloom/issues/573))
* **cl-workflow:** replace the role and dispatch guards with one small guard ([#570](https://github.com/CedarLoom/cedarloom/issues/570))
* **cl-workflow:** remove the full, dev, lite and digest skills and the generic skills ([#569](https://github.com/CedarLoom/cedarloom/issues/569))

### Features

* **cl-orchestration:** add the runtime adapter contract and the plain adapter ([#568](https://github.com/CedarLoom/cedarloom/issues/568)) ([f45921d](https://github.com/CedarLoom/cedarloom/commit/f45921ddc64eefc082bf40b1da5078d03c78c65a))
* **cl-workflow:** pick the flow by risk class and shrink the workflow skill ([#573](https://github.com/CedarLoom/cedarloom/issues/573)) ([c582383](https://github.com/CedarLoom/cedarloom/commit/c5823833b4e089dfd590b0f8487fa9f27f33aa78))
* **cl-workflow:** remove the full, dev, lite and digest skills and the generic skills ([#569](https://github.com/CedarLoom/cedarloom/issues/569)) ([f7196cf](https://github.com/CedarLoom/cedarloom/commit/f7196cf6ffde634e67944c57725ea1e8de0dc142))
* **cl-workflow:** replace the role and dispatch guards with one small guard ([#570](https://github.com/CedarLoom/cedarloom/issues/570)) ([0e26f25](https://github.com/CedarLoom/cedarloom/commit/0e26f259f0629006c67e841575e9c5bd134c3aaf))


### Bug Fixes

* **cl-orchestration:** fill the docs/agents/bots.md copy correctly ([#554](https://github.com/CedarLoom/cedarloom/issues/554)) ([c2a8a88](https://github.com/CedarLoom/cedarloom/commit/c2a8a88b648eab92f96349742a98f8ed05f596fa))
* **cl-orchestration:** page the stall worker list, count under the lock, write threads through no link ([#559](https://github.com/CedarLoom/cedarloom/issues/559)) ([49bb4fb](https://github.com/CedarLoom/cedarloom/commit/49bb4fb46c10c1a874ce8ec8f147a9a629ba286d))

## [0.7.0](https://github.com/CedarLoom/cedarloom/compare/cedarloom-orchestration-v0.6.0...cedarloom-orchestration-v0.7.0) (2026-12-04)


### ⚠ BREAKING CHANGES

* **cl-orchestration:** land ready pull requests in parallel and start bot runs on events ([#525](https://github.com/CedarLoom/cedarloom/issues/525))
* **cl-orchestration:** close the issue when its pull request merges, by default ([#532](https://github.com/CedarLoom/cedarloom/issues/532))
* **cl-orchestration:** gate the 15-minute pick sweep on the host fair share ([#489](https://github.com/CedarLoom/cedarloom/issues/489))
* **cl-orchestration:** start no worker after a failed automatic start ([#514](https://github.com/CedarLoom/cedarloom/issues/514))

### Features

* **cl-orchestration:** close the issue when its pull request merges, by default ([#532](https://github.com/CedarLoom/cedarloom/issues/532)) ([1b0101c](https://github.com/CedarLoom/cedarloom/commit/1b0101cff805e830cf2d5d079b5d2a2fa9e276ab))
* **cl-orchestration:** count every core for the "auto" worker ceiling ([#540](https://github.com/CedarLoom/cedarloom/issues/540)) ([6b6c0ae](https://github.com/CedarLoom/cedarloom/commit/6b6c0ae5b0f0058fed62759d07bd760f416333dc))
* **cl-orchestration:** gate the 15-minute pick sweep on the host fair share ([#489](https://github.com/CedarLoom/cedarloom/issues/489)) ([d04c39b](https://github.com/CedarLoom/cedarloom/commit/d04c39b55e39b6699f74eef3548963df6bf813c9)), closes [#460](https://github.com/CedarLoom/cedarloom/issues/460)
* **cl-orchestration:** land ready pull requests in parallel and start bot runs on events ([#525](https://github.com/CedarLoom/cedarloom/issues/525)) ([6fefab5](https://github.com/CedarLoom/cedarloom/commit/6fefab5d181fae5fc0fb93d8121a9e922b08d3fb))
* **cl-orchestration:** land the owner's pull requests on any plain branch ([#528](https://github.com/CedarLoom/cedarloom/issues/528)) ([0d5dc45](https://github.com/CedarLoom/cedarloom/commit/0d5dc45a1c6c0f430e616ca1ab231d95ad57d941))


### Bug Fixes

* **cl-orchestration:** break a host limit lock token only when its holder is gone ([#516](https://github.com/CedarLoom/cedarloom/issues/516)) ([aa7334a](https://github.com/CedarLoom/cedarloom/commit/aa7334ad45cf477225b0b096b2dc3a59ecddafdd))
* **cl-orchestration:** hold only the pull request whose merge GitHub refused ([#503](https://github.com/CedarLoom/cedarloom/issues/503)) ([e20d921](https://github.com/CedarLoom/cedarloom/commit/e20d9213143220748531e795cb3110f426ca6fc5))
* **cl-orchestration:** name a stall in catch-up only when the job really stopped ([#523](https://github.com/CedarLoom/cedarloom/issues/523)) ([d1581a4](https://github.com/CedarLoom/cedarloom/commit/d1581a4270e37a258810cd2e7f111af2b0100763))
* **cl-orchestration:** refuse a bot home with . or .. segments or a link ([#508](https://github.com/CedarLoom/cedarloom/issues/508)) ([e24f877](https://github.com/CedarLoom/cedarloom/commit/e24f877863527fb6254af7c813466745d06d2e06))
* **cl-orchestration:** skip a listed repository with issues off in the sweeps ([#487](https://github.com/CedarLoom/cedarloom/issues/487)) ([e68704a](https://github.com/CedarLoom/cedarloom/commit/e68704a738cd82b08a159cdac0ff5f88d4d4c336))
* **cl-orchestration:** skip a stacked pull request in the catch-up sweep ([#519](https://github.com/CedarLoom/cedarloom/issues/519)) ([49a4100](https://github.com/CedarLoom/cedarloom/commit/49a4100a236238cdbfb796a57e179761bf7c5e0c))
* **cl-orchestration:** start no worker after a failed automatic start ([#514](https://github.com/CedarLoom/cedarloom/issues/514)) ([acce783](https://github.com/CedarLoom/cedarloom/commit/acce78352a3e4493e6b5b67e55d26170ea0eb0f4))
* **cl-workflow:** fix only review findings with a failure scenario, settle the rest ([#546](https://github.com/CedarLoom/cedarloom/issues/546)) ([ceac546](https://github.com/CedarLoom/cedarloom/commit/ceac546764975b20c60b1c2560f40450d12339ac))

## [0.6.0](https://github.com/CedarLoom/cedarloom/compare/cedarloom-orchestration-v0.5.0...cedarloom-orchestration-v0.6.0) (2026-12-03)


### ⚠ BREAKING CHANGES

* **cl-orchestration:** land an owner-only, release or critical pull request at the owner's Orca yes ([#456](https://github.com/CedarLoom/cedarloom/issues/456))
* write GitHub texts from fields through text.mts, with STE-based writing rules ([#434](https://github.com/CedarLoom/cedarloom/issues/434))

### Features

* **cl-orchestration:** land an owner-only, release or critical pull request at the owner's Orca yes ([#456](https://github.com/CedarLoom/cedarloom/issues/456)) ([f344ec3](https://github.com/CedarLoom/cedarloom/commit/f344ec39c8c79a4b69092d0bc5e9f402b8cfe0d9))
* **cl-repo:** propose a CODEOWNERS file of the owner-only paths at setup ([#457](https://github.com/CedarLoom/cedarloom/issues/457)) ([48e3148](https://github.com/CedarLoom/cedarloom/commit/48e3148a615fdd4af8588c07e577bf1e78391c66))
* write GitHub texts from fields through text.mts, with STE-based writing rules ([#434](https://github.com/CedarLoom/cedarloom/issues/434)) ([86119fc](https://github.com/CedarLoom/cedarloom/commit/86119fc913cbdb20cd953ab4461bec21636c9891))


### Bug Fixes

* **cl-orchestration:** count only the weekly room accounts still have in the host limit ([#471](https://github.com/CedarLoom/cedarloom/issues/471)) ([4a2b868](https://github.com/CedarLoom/cedarloom/commit/4a2b86843e766e3a6dac70cc781d23381ca89783))

## [0.5.0](https://github.com/CedarLoom/cedarloom/compare/cedarloom-orchestration-v0.4.0...cedarloom-orchestration-v0.5.0) (2026-12-02)


### ⚠ BREAKING CHANGES

* project bots review, approve and land their own work ([#426](https://github.com/CedarLoom/cedarloom/issues/426))

### Features

* project bots review, approve and land their own work ([#426](https://github.com/CedarLoom/cedarloom/issues/426)) ([9c7c8b9](https://github.com/CedarLoom/cedarloom/commit/9c7c8b93bf185629928ac3432140f44aa7025e8a))


### Bug Fixes

* **cl-orchestration:** count void re-checks per head and cite eval rules by section ([#432](https://github.com/CedarLoom/cedarloom/issues/432)) ([45c2c77](https://github.com/CedarLoom/cedarloom/commit/45c2c77a0cb004c6c5cd07704675455f6789d222))
* ignore review.soloOwner with a warning ([#433](https://github.com/CedarLoom/cedarloom/issues/433)) ([3450607](https://github.com/CedarLoom/cedarloom/commit/3450607a11c6e772e6915441f9a78c5b6cb62716))

## [0.4.0](https://github.com/CedarLoom/cedarloom/compare/cedarloom-orchestration-v0.3.0...cedarloom-orchestration-v0.4.0) (2026-12-02)


### ⚠ BREAKING CHANGES

* read the bot role from the bot home and retire the coordinator role ([#410](https://github.com/CedarLoom/cedarloom/issues/410))
* **cl-orchestration:** derive the host worker limit from measured memory, load, disk and account usage ([#408](https://github.com/CedarLoom/cedarloom/issues/408))
* run the TypeScript hook sources directly on Node.js 22.18.0 or later ([#391](https://github.com/CedarLoom/cedarloom/issues/391))
* **cl-workflow:** make /cl-workflow:away take every session on this machine away ([#399](https://github.com/CedarLoom/cedarloom/issues/399))

### Features

* **cl-orchestration:** derive the host worker limit from measured memory, load, disk and account usage ([#408](https://github.com/CedarLoom/cedarloom/issues/408)) ([4db82be](https://github.com/CedarLoom/cedarloom/commit/4db82beba463ba17ad71d7452e50def1b61627f5))
* **cl-workflow:** make /cl-workflow:away take every session on this machine away ([#399](https://github.com/CedarLoom/cedarloom/issues/399)) ([a1c938e](https://github.com/CedarLoom/cedarloom/commit/a1c938e672e856b903ef3ad9c9cad732e61b166f))
* let the project bot land pull requests without a state file through merge.mjs, and read option text as text ([#398](https://github.com/CedarLoom/cedarloom/issues/398)) ([f6781da](https://github.com/CedarLoom/cedarloom/commit/f6781da1c30979d053e435d88c05e75cf10265c9))
* read the bot role from the bot home and retire the coordinator role ([#410](https://github.com/CedarLoom/cedarloom/issues/410)) ([ebb84eb](https://github.com/CedarLoom/cedarloom/commit/ebb84eb46a84e9e6f5b6d2e05b46bef831be36be))
* run the TypeScript hook sources directly on Node.js 22.18.0 or later ([#391](https://github.com/CedarLoom/cedarloom/issues/391)) ([bcd0007](https://github.com/CedarLoom/cedarloom/commit/bcd0007262592ba20286e09341da24f2b5eafccb))


### Bug Fixes

* **cl-orchestration:** refuse an Orca command with a word the shell fills in ([#404](https://github.com/CedarLoom/cedarloom/issues/404)) ([dd499ab](https://github.com/CedarLoom/cedarloom/commit/dd499ab93b4311aba790599b6be28a70eb2319d2))

## [0.3.0](https://github.com/CedarLoom/cedarloom/compare/cedarloom-orchestration-v0.2.0...cedarloom-orchestration-v0.3.0) (2026-12-02)


### Features

* **cl-orchestration:** land solo-owner pull requests on the reviewer's approval comment ([#400](https://github.com/CedarLoom/cedarloom/issues/400)) ([4a58628](https://github.com/CedarLoom/cedarloom/commit/4a5862841ee23778e678e6c68bce0e83fd8656f0))
* **cl-orchestration:** sort red runs as real, flaky or infrastructure ([#380](https://github.com/CedarLoom/cedarloom/issues/380)) ([51f03cb](https://github.com/CedarLoom/cedarloom/commit/51f03cbf9f82b300797ee61fe0451f657192e65c))

## [0.2.0](https://github.com/CedarLoom/cedarloom/compare/cedarloom-orchestration-v0.1.0...cedarloom-orchestration-v0.2.0) (2026-12-01)


### ⚠ BREAKING CHANGES

* deliver the working rules and use their risk classes everywhere ([#373](https://github.com/CedarLoom/cedarloom/issues/373))
* **cl-orchestration:** merge only a head the reviewer bot approved on GitHub ([#369](https://github.com/CedarLoom/cedarloom/issues/369))
* **cl-orchestration:** fold cl-builder into the project bot ([#367](https://github.com/CedarLoom/cedarloom/issues/367))
* **cl-orchestration:** build chats by handoff to cl-builder, review handoff and a red main rule ([#339](https://github.com/CedarLoom/cedarloom/issues/339))
* **cl-orchestration:** one project bot over several repositories ([#334](https://github.com/CedarLoom/cedarloom/issues/334))
* **cl-orchestration:** refuse a rewritten origin in the policy reader ([#323](https://github.com/CedarLoom/cedarloom/issues/323))
* **cl-orchestration:** reconciliation finds moved tags and reports an unreadable base ([#313](https://github.com/CedarLoom/cedarloom/issues/313))
* **cl-orchestration:** approvals found, created and filed by approval.mjs ([#278](https://github.com/CedarLoom/cedarloom/issues/278))
* the project bot replaces the coordinator run ([#273](https://github.com/CedarLoom/cedarloom/issues/273))
* **cl-orchestration:** drop digest, recurring runs, facts.mjs and keepRunning ([#267](https://github.com/CedarLoom/cedarloom/issues/267))
* **cl-orchestration:** drop worker mail, follow-up sends and the in-chat merge watch ([#266](https://github.com/CedarLoom/cedarloom/issues/266))
* **cl-orchestration:** a fresh worker and the probe report through a result file ([#265](https://github.com/CedarLoom/cedarloom/issues/265))
* **cl-orchestration:** drop the in-chat watch, gates, dialogs and permissionPrompts ([#264](https://github.com/CedarLoom/cedarloom/issues/264))
* **cl-orchestration:** drop the handoff file, resume and the roles page ([#263](https://github.com/CedarLoom/cedarloom/issues/263))
* **cl-orchestration:** drop coordinator context rotation ([#259](https://github.com/CedarLoom/cedarloom/issues/259))
* **cl-orchestration:** coordinate is the entry to the project bots ([#257](https://github.com/CedarLoom/cedarloom/issues/257))
* **coordinate:** guard bot state writes and host limit races, one review of record per head ([#252](https://github.com/CedarLoom/cedarloom/issues/252))
* license under MIT ([#218](https://github.com/CedarLoom/cedarloom/issues/218))
* one model map and its resolver ([#214](https://github.com/CedarLoom/cedarloom/issues/214))
* the coordinator reads its policy from `cedarloom.json` at the repository root (`schemaVersion` 3, with `$schema` set to `https://cedarloom.github.io/cedarloom/schema/cedarloom.json`).
* remove compatibility and dead code ([#212](https://github.com/CedarLoom/cedarloom/issues/212))
* require Claude Code 2.1.330 through engines in plugin.json ([#199](https://github.com/CedarLoom/cedarloom/issues/199))
* **cl-orchestration:** remove sandbox support ([#152](https://github.com/CedarLoom/cedarloom/issues/152))
* remove retired skills and legacy paths ([#137](https://github.com/CedarLoom/cedarloom/issues/137))

### Features

* cedarloom.json replaces the policy file ([#209](https://github.com/CedarLoom/cedarloom/issues/209)) ([0fa35d5](https://github.com/CedarLoom/cedarloom/commit/0fa35d538bc3877c120b53619dbf3527e31b6890))
* **cl-orchestration:** a fresh worker and the probe report through a result file ([#265](https://github.com/CedarLoom/cedarloom/issues/265)) ([b0f5c4c](https://github.com/CedarLoom/cedarloom/commit/b0f5c4c8b346364bd1e8bf75b8d227be06564dde))
* **cl-orchestration:** approvals found, created and filed by approval.mjs ([#278](https://github.com/CedarLoom/cedarloom/issues/278)) ([c430d61](https://github.com/CedarLoom/cedarloom/commit/c430d61633bc17166be76be6e7be7baa13e2fbe7))
* **cl-orchestration:** bot setup posts all Create cards, finishes the bots on the next run ([#332](https://github.com/CedarLoom/cedarloom/issues/332)) ([b71114a](https://github.com/CedarLoom/cedarloom/commit/b71114a11e52291dcdfc0a605718bccc4b6d4b2a))
* **cl-orchestration:** build chats by handoff to cl-builder, review handoff and a red main rule ([#339](https://github.com/CedarLoom/cedarloom/issues/339)) ([2f30a3c](https://github.com/CedarLoom/cedarloom/commit/2f30a3c655ee214179a3d10fa5ad380872b00d29))
* **cl-orchestration:** builder, reviewer and maintain role bots ([#116](https://github.com/CedarLoom/cedarloom/issues/116)) ([07eccfd](https://github.com/CedarLoom/cedarloom/commit/07eccfd755f8f33fec95c85418e217c189698faa))
* **cl-orchestration:** cl-cleanup bot ([#365](https://github.com/CedarLoom/cedarloom/issues/365)) ([9ebebfa](https://github.com/CedarLoom/cedarloom/commit/9ebebfaf96b33f8929fe2a843cf8dc52f7276240))
* **cl-orchestration:** coordinate is the entry to the project bots ([#257](https://github.com/CedarLoom/cedarloom/issues/257)) ([57425ef](https://github.com/CedarLoom/cedarloom/commit/57425efac1a0f710564a2f814c286cd0c1a173da))
* **cl-orchestration:** digest skill on request ([#290](https://github.com/CedarLoom/cedarloom/issues/290)) ([5c5d46c](https://github.com/CedarLoom/cedarloom/commit/5c5d46c7ae66632106718c79758b24b7be5274cf))
* **cl-orchestration:** drop coordinator context rotation ([#259](https://github.com/CedarLoom/cedarloom/issues/259)) ([5bb2240](https://github.com/CedarLoom/cedarloom/commit/5bb2240db01de0ee53457b431dd98254a3468475))
* **cl-orchestration:** drop digest, recurring runs, facts.mjs and keepRunning ([#267](https://github.com/CedarLoom/cedarloom/issues/267)) ([5a5ee8f](https://github.com/CedarLoom/cedarloom/commit/5a5ee8f6c8a98a84383efb8ce1d9543de52dd3f1))
* **cl-orchestration:** drop the handoff file, resume and the roles page ([#263](https://github.com/CedarLoom/cedarloom/issues/263)) ([2818c8c](https://github.com/CedarLoom/cedarloom/commit/2818c8cb0316f15d1418dff774f104552236dab4))
* **cl-orchestration:** drop the in-chat watch, gates, dialogs and permissionPrompts ([#264](https://github.com/CedarLoom/cedarloom/issues/264)) ([c481ab5](https://github.com/CedarLoom/cedarloom/commit/c481ab5b0cb032f4a9b9eeacffb8be7e269e4c89))
* **cl-orchestration:** drop worker mail, follow-up sends and the in-chat merge watch ([#266](https://github.com/CedarLoom/cedarloom/issues/266)) ([280e365](https://github.com/CedarLoom/cedarloom/commit/280e365b844c3985200f65b706cd4f0cde006212))
* **cl-orchestration:** fold cl-builder into the project bot ([#367](https://github.com/CedarLoom/cedarloom/issues/367)) ([0c97863](https://github.com/CedarLoom/cedarloom/commit/0c97863d4fa696342df797390086ac87a57b0631))
* **cl-orchestration:** maintain bot backlog batch and security alert rule ([#335](https://github.com/CedarLoom/cedarloom/issues/335)) ([5c22b75](https://github.com/CedarLoom/cedarloom/commit/5c22b75e1944e0534e22d8cf475b29019ba0a6fd))
* **cl-orchestration:** one bot per development stage in setup ([#80](https://github.com/CedarLoom/cedarloom/issues/80)) ([be7311b](https://github.com/CedarLoom/cedarloom/commit/be7311b4bd060edb68a722c430cbe68678fddb98))
* **cl-orchestration:** one project bot over several repositories ([#334](https://github.com/CedarLoom/cedarloom/issues/334)) ([d57fbf6](https://github.com/CedarLoom/cedarloom/commit/d57fbf60ad563af6e38cfdd5b3c20db051e49897))
* **cl-orchestration:** pickup orders ready issues by the Priority field ([#114](https://github.com/CedarLoom/cedarloom/issues/114)) ([45ee1d7](https://github.com/CedarLoom/cedarloom/commit/45ee1d7d95e3750a45ebc5a38d8b1adfbfd966fe))
* **cl-orchestration:** planner bot with owner-approved goal cards pinned by hash ([#333](https://github.com/CedarLoom/cedarloom/issues/333)) ([ea659b9](https://github.com/CedarLoom/cedarloom/commit/ea659b95639922f325327fbd67f94f7c290ba233))
* **cl-orchestration:** remove sandbox support ([#152](https://github.com/CedarLoom/cedarloom/issues/152)) ([82816b8](https://github.com/CedarLoom/cedarloom/commit/82816b875168eafffed1ae827470692d7d055f1a))
* **cl-orchestration:** render worker specs with spec.mjs ([#262](https://github.com/CedarLoom/cedarloom/issues/262)) ([790ee5f](https://github.com/CedarLoom/cedarloom/commit/790ee5f72f3b966632f1545de7516517c404af2d))
* **cl-orchestration:** shared role bots for all repositories, with a host-wide run limit ([#125](https://github.com/CedarLoom/cedarloom/issues/125)) ([fd6f534](https://github.com/CedarLoom/cedarloom/commit/fd6f534daecfb81e91ed3e3a6b776b7a91834c07))
* **cl-orchestration:** start workers in parallel up to the free host limit slots ([#336](https://github.com/CedarLoom/cedarloom/issues/336)) ([ad8b3cf](https://github.com/CedarLoom/cedarloom/commit/ad8b3cf450b62abd4fa52bf200dfdb935609733e))
* **cl-workflow:** one away command, questions open by default ([#93](https://github.com/CedarLoom/cedarloom/issues/93)) ([f254cab](https://github.com/CedarLoom/cedarloom/commit/f254cabe152d4358b5812783c65799faf7d7cad0))
* **cl-workflow:** zoom-out design check agent and /cl-skills:zoom-out ([#294](https://github.com/CedarLoom/cedarloom/issues/294)) ([f48db86](https://github.com/CedarLoom/cedarloom/commit/f48db86d7d8d8aa0a35b1b62e7726d3f02274276))
* **coordinate:** add merge.mjs, the single merge entry point for bots ([#29](https://github.com/CedarLoom/cedarloom/issues/29)) ([84b351f](https://github.com/CedarLoom/cedarloom/commit/84b351fb9502d6ec2a2e289dcfff9ae11d45c954))
* **coordinate:** add the bot brief and per-automation procedures ([#36](https://github.com/CedarLoom/cedarloom/issues/36)) ([d3f9d88](https://github.com/CedarLoom/cedarloom/commit/d3f9d886fa10ea5f1aceee1f164ab119c46035e0))
* **coordinate:** add the catch-up precheck and daily run limits ([#33](https://github.com/CedarLoom/cedarloom/issues/33)) ([cd4640a](https://github.com/CedarLoom/cedarloom/commit/cd4640a79f5f4e4e2849b6bada4a8bf37e1ef54c))
* **coordinate:** branch deletion and start checks as scripts ([#73](https://github.com/CedarLoom/cedarloom/issues/73)) ([c8c7009](https://github.com/CedarLoom/cedarloom/commit/c8c7009508d16b46c9b209c410f480bc93a3b2c0))
* **coordinate:** guard refuses bypass flags, clone checkouts and direct merges ([#247](https://github.com/CedarLoom/cedarloom/issues/247)) ([55d0dca](https://github.com/CedarLoom/cedarloom/commit/55d0dca326482843152bb327b4564c07a6ad11b8))
* **coordinate:** script the commit-and-push checks and the reconciliation ([#28](https://github.com/CedarLoom/cedarloom/issues/28)) ([d156adf](https://github.com/CedarLoom/cedarloom/commit/d156adf69cfbda692b7ce7f3ef5a68dc14c81ae6))
* deliver the working rules and use their risk classes everywhere ([#373](https://github.com/CedarLoom/cedarloom/issues/373)) ([9ab7df2](https://github.com/CedarLoom/cedarloom/commit/9ab7df21913dd3ff7fceff2a9bbf90035f69220c))
* one model map and its resolver ([#214](https://github.com/CedarLoom/cedarloom/issues/214)) ([fe12861](https://github.com/CedarLoom/cedarloom/commit/fe128615696d7cb517817be21455e76249a27f0e))
* remove compatibility and dead code ([#212](https://github.com/CedarLoom/cedarloom/issues/212)) ([c6f2c72](https://github.com/CedarLoom/cedarloom/commit/c6f2c72526bc8e364aaff2288fbfc854d95de6d2))
* remove retired skills and legacy paths ([#137](https://github.com/CedarLoom/cedarloom/issues/137)) ([2a0727c](https://github.com/CedarLoom/cedarloom/commit/2a0727c3228fcb3a6a7889c09686f5e68139e6fd))
* require Claude Code 2.1.330 through engines in plugin.json ([#199](https://github.com/CedarLoom/cedarloom/issues/199)) ([82cb662](https://github.com/CedarLoom/cedarloom/commit/82cb662f0e7f1408375fae3002dc2ad213de5c7f))
* **setup:** add a Bots step for the project bot and its role bots ([#39](https://github.com/CedarLoom/cedarloom/issues/39)) ([aa6d872](https://github.com/CedarLoom/cedarloom/commit/aa6d872bd6b4f2cc990e466e5f209914960605be))


### Bug Fixes

* **cl-orchestration:** a finished planner or worker result starts the pick sweep ([#86](https://github.com/CedarLoom/cedarloom/issues/86)) ([58278d6](https://github.com/CedarLoom/cedarloom/commit/58278d6312b94aa35a6668da14deee71ca0d6647))
* **cl-orchestration:** a long review thread by an untrusted author no longer stops the thread pull ([#325](https://github.com/CedarLoom/cedarloom/issues/325)) ([d3b2ed5](https://github.com/CedarLoom/cedarloom/commit/d3b2ed547e85e024ce54d5ca5630a06785afa350))
* **cl-orchestration:** an Orca model or background wait is a notice, not a stop ([#196](https://github.com/CedarLoom/cedarloom/issues/196)) ([36a0aba](https://github.com/CedarLoom/cedarloom/commit/36a0aba103be554b3def383ef29e8acbb85198d3))
* **cl-orchestration:** approval answers with a full stop in the option, malformed answer comments and placeholder false positives ([#331](https://github.com/CedarLoom/cedarloom/issues/331)) ([fd07851](https://github.com/CedarLoom/cedarloom/commit/fd07851036c9f1baab39c4ecddabfcc5fef67299))
* **cl-orchestration:** approval edge cases and the project's start label ([#260](https://github.com/CedarLoom/cedarloom/issues/260)) ([81c1888](https://github.com/CedarLoom/cedarloom/commit/81c18889458dcd181efabc27a9a395cee970d639))
* **cl-orchestration:** check origin's URL against --repo before a push ([#307](https://github.com/CedarLoom/cedarloom/issues/307)) ([ada8c5d](https://github.com/CedarLoom/cedarloom/commit/ada8c5d0e6e50331a22c8c7f5ded6c5a7f21f712))
* **cl-orchestration:** close host limit and follow-up counting gaps ([#148](https://github.com/CedarLoom/cedarloom/issues/148)) ([23995ab](https://github.com/CedarLoom/cedarloom/commit/23995abb3b89eede031bb7f1b71f62d26634451a))
* **cl-orchestration:** dispatch guard closes the option and folder gaps, with a test per guard path ([#310](https://github.com/CedarLoom/cedarloom/issues/310)) ([93f871b](https://github.com/CedarLoom/cedarloom/commit/93f871bcdbe2b17db6465aff80e2c78fa6483a67))
* **cl-orchestration:** head agent comments in thread files and page the approval lookup ([#364](https://github.com/CedarLoom/cedarloom/issues/364)) ([da6bccc](https://github.com/CedarLoom/cedarloom/commit/da6bcccc94d56b94f3f66de103c1c3704260d7d8))
* **cl-orchestration:** host limit lock that never frees a held slot ([#149](https://github.com/CedarLoom/cedarloom/issues/149)) ([6af917c](https://github.com/CedarLoom/cedarloom/commit/6af917c5de9301fc7b4250d5341de21ed3c3b4ff))
* **cl-orchestration:** keep follow-ups and digests of public repositories local ([#55](https://github.com/CedarLoom/cedarloom/issues/55)) ([07e63f9](https://github.com/CedarLoom/cedarloom/commit/07e63f92b4518405b946feb5a0193cdd7c369c96))
* **cl-orchestration:** keep the question queue local and fail closed on cut lists ([#229](https://github.com/CedarLoom/cedarloom/issues/229)) ([caee134](https://github.com/CedarLoom/cedarloom/commit/caee134bf8b78a0d40accd9310e8e75da4b4cb7a))
* **cl-orchestration:** key every owner answer a pull request run takes ([#241](https://github.com/CedarLoom/cedarloom/issues/241)) ([23c2b54](https://github.com/CedarLoom/cedarloom/commit/23c2b54d03735f7cdbe4d42cdb0ea3fc7b0357d9))
* **cl-orchestration:** merge only a head the reviewer bot approved on GitHub ([#369](https://github.com/CedarLoom/cedarloom/issues/369)) ([4501aa0](https://github.com/CedarLoom/cedarloom/commit/4501aa05fc28ba8634464858820a55f121e9a42e))
* **cl-orchestration:** merge.mjs requires the policy's required checks green on the head ([#230](https://github.com/CedarLoom/cedarloom/issues/230)) ([e4c348a](https://github.com/CedarLoom/cedarloom/commit/e4c348afa11edc4d47c834f55f77761cab06ee15))
* **cl-orchestration:** project bot starts no fix run for a cancelled or awaiting check ([#198](https://github.com/CedarLoom/cedarloom/issues/198)) ([14e98d8](https://github.com/CedarLoom/cedarloom/commit/14e98d897e3a13f47a25c94faabaf13d7de1f59d))
* **cl-orchestration:** recognise each owner answer exactly once ([#91](https://github.com/CedarLoom/cedarloom/issues/91)) ([08bc326](https://github.com/CedarLoom/cedarloom/commit/08bc326549d5527f94a15d8fa452076dcf775a2f))
* **cl-orchestration:** reconciliation finds moved tags and reports an unreadable base ([#313](https://github.com/CedarLoom/cedarloom/issues/313)) ([4a419df](https://github.com/CedarLoom/cedarloom/commit/4a419dfbfabe2e149b43c401419b2acafc20d55f))
* **cl-orchestration:** refuse a rewritten origin in the policy reader ([#323](https://github.com/CedarLoom/cedarloom/issues/323)) ([6bfb04d](https://github.com/CedarLoom/cedarloom/commit/6bfb04ddbe500bb66ef8cb9a892b0068bbf7b9f5))
* **cl-orchestration:** rotation restore skips a subagent's compaction ([#197](https://github.com/CedarLoom/cedarloom/issues/197)) ([9ee7075](https://github.com/CedarLoom/cedarloom/commit/9ee7075b7e38f71b000efe7710a60f07a37222d9))
* **cl-orchestration:** setup-bots asks about isolation every time, counts a planned policy and guards results/ ([#249](https://github.com/CedarLoom/cedarloom/issues/249)) ([fbab073](https://github.com/CedarLoom/cedarloom/commit/fbab073acceddfdc8b12d29da6bd4a8556e3597f))
* **cl-orchestration:** start checks read home paths, settings-relative rules and unread manifest keys ([#309](https://github.com/CedarLoom/cedarloom/issues/309)) ([26356b6](https://github.com/CedarLoom/cedarloom/commit/26356b63c06abdac429355fccf86e7a2b0ccc4b8))
* **cl-orchestration:** state decide writes under the lock and refuses an unreadable file ([#327](https://github.com/CedarLoom/cedarloom/issues/327)) ([276050d](https://github.com/CedarLoom/cedarloom/commit/276050db5ef488cad83aed9a6ded9576a3ebf85f))
* **cl-workflow:** bot roles in every bot setting; unknown roles take the strictest rules ([#88](https://github.com/CedarLoom/cedarloom/issues/88)) ([77a5b33](https://github.com/CedarLoom/cedarloom/commit/77a5b33816d4aec7d10c4bf1fb4eb00ba29da208))
* **cl-workflow:** decode ANSI-C quoting before every guard check ([#97](https://github.com/CedarLoom/cedarloom/issues/97)) ([82d1a87](https://github.com/CedarLoom/cedarloom/commit/82d1a8704c1ff669dac28735738d62edd2eb60fc))
* **cl-workflow:** refuse answer mode in unattended sessions ([#71](https://github.com/CedarLoom/cedarloom/issues/71)) ([cd8f1fc](https://github.com/CedarLoom/cedarloom/commit/cd8f1fc531350a26dc68c898d57a1e2ac2a79693))
* **cl-workflow:** refuse builder pushes hidden by inner shells, pass grep search text ([#244](https://github.com/CedarLoom/cedarloom/issues/244)) ([1817333](https://github.com/CedarLoom/cedarloom/commit/1817333e815bb9efab69704661f51b3be77568f6))
* close lint, boundary and skill text gaps; document bare skill names ([#363](https://github.com/CedarLoom/cedarloom/issues/363)) ([91d8b85](https://github.com/CedarLoom/cedarloom/commit/91d8b8576518fb54efdc47d2482b5170faa3710f))
* **coordinate:** catch-up red set, fix-handled green heads, input checks ([#250](https://github.com/CedarLoom/cedarloom/issues/250)) ([4fa5226](https://github.com/CedarLoom/cedarloom/commit/4fa5226e64d267b867e97581ed125a1daf94badf))
* **coordinate:** guard bot state writes and host limit races, one review of record per head ([#252](https://github.com/CedarLoom/cedarloom/issues/252)) ([52b1b73](https://github.com/CedarLoom/cedarloom/commit/52b1b73c46b6cb81ec90e84d3a374c4f9bbfbe2d))
* hold unclear issues at Pick, label every answered question, state the band's Ponytail rule ([#10](https://github.com/CedarLoom/cedarloom/issues/10)) ([1813bec](https://github.com/CedarLoom/cedarloom/commit/1813bec074918f79c1f53d7e86e50dc7c24c347e))
* read classifyAllShell as a boolean, run the audit live script on macOS, clear GIT_SSH_COMMAND in the policy test ([#240](https://github.com/CedarLoom/cedarloom/issues/240)) ([0030c42](https://github.com/CedarLoom/cedarloom/commit/0030c42d34c6533b3106f799487bd9b94c00af14))
* refuse a CedarLoom label as startLabel, setup asks about never-run commands and deploys ([#242](https://github.com/CedarLoom/cedarloom/issues/242)) ([ade8a36](https://github.com/CedarLoom/cedarloom/commit/ade8a3618ae0bef714552cdd1c94ef1c19ab22d4))
* resolve the token budget path warnings ([#224](https://github.com/CedarLoom/cedarloom/issues/224)) ([e101360](https://github.com/CedarLoom/cedarloom/commit/e101360ccbf2fdaa173b3212e22da5bb933b57d7))
* review rounds read one way in the workflow and the coordinator ([#18](https://github.com/CedarLoom/cedarloom/issues/18)) ([5714d2b](https://github.com/CedarLoom/cedarloom/commit/5714d2b6217e6b9464a1437e5ef8fa78b25a568a))
* role bots read no raw comments, and the question queue survives rm -r, mv and a .gitignore re-include ([#366](https://github.com/CedarLoom/cedarloom/issues/366)) ([a530086](https://github.com/CedarLoom/cedarloom/commit/a53008671beaa081f207e5cf6ddcc02963602594))


### Documentation

* the project bot replaces the coordinator run ([#273](https://github.com/CedarLoom/cedarloom/issues/273)) ([b80fe06](https://github.com/CedarLoom/cedarloom/commit/b80fe06ea8387e68ae885b591e4aa6ef521d3148))


### Miscellaneous Chores

* license under MIT ([#218](https://github.com/CedarLoom/cedarloom/issues/218)) ([46501fd](https://github.com/CedarLoom/cedarloom/commit/46501fd63576057b4c28aba8be7b21cb375fd14d))

## 0.1.0 (2026-11-18)


### Features

* initial commit, CedarLoom Claude Code plugins ([3f806a2](https://github.com/CedarLoom/cedarloom/commit/3f806a2e00f17e60ce81488a4a2f55ed73834220))
