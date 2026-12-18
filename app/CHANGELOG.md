# Changelog

## [0.21.0](https://github.com/CedarLoom/app/compare/v0.20.0...v0.21.0) (2026-12-17)


### Features

* read the CedarLoom CLI 0.45 ([#492](https://github.com/CedarLoom/app/issues/492)) ([fcc37b0](https://github.com/CedarLoom/app/commit/fcc37b0310d875cf0e32ac5f99e496c1aaa43fa4))
* **ui:** run watcher, repository, feature and ownerAsk actions from the command palette ([#477](https://github.com/CedarLoom/app/issues/477)) ([2b011ef](https://github.com/CedarLoom/app/commit/2b011ef78e1622548d45c11e8675870f9c12e6a4))

## [0.20.0](https://github.com/CedarLoom/app/compare/v0.19.0...v0.20.0) (2026-12-17)


### Features

* **app:** stream run and proposal changes from GET /api/events ([#484](https://github.com/CedarLoom/app/issues/484)) ([aece0ed](https://github.com/CedarLoom/app/commit/aece0ed1552be2230c7ac9e9b3727fef6001b774))
* **ui:** row actions and action input in extension views ([#489](https://github.com/CedarLoom/app/issues/489)) ([1bafcb7](https://github.com/CedarLoom/app/commit/1bafcb7cd3dc4b7f976d460fccec0a57f2681b5a))
* **ui:** show the revert rate per period on the flow view ([#481](https://github.com/CedarLoom/app/issues/481)) ([8406491](https://github.com/CedarLoom/app/commit/8406491550682bce0481ab6e22c64e026de16b65))

## [0.19.0](https://github.com/CedarLoom/app/compare/v0.18.0...v0.19.0) (2026-12-17)


### Features

* **ui:** apply structured config compare set targets on the Settings Config tab ([#456](https://github.com/CedarLoom/app/issues/456)) ([e222b3f](https://github.com/CedarLoom/app/commit/e222b3f63807d303c212b03c4828a3178ad1787c))
* **ui:** rank command palette entries with fuzzy match, recent picks and groups ([#468](https://github.com/CedarLoom/app/issues/468)) ([0ad25f1](https://github.com/CedarLoom/app/commit/0ad25f1aa76b3a46a70f63dce7b17f6402b041bb))
* **ui:** redesign the Inbox drawer with problem cards, count tiles and aligned repository counts ([#466](https://github.com/CedarLoom/app/issues/466)) ([862d4e7](https://github.com/CedarLoom/app/commit/862d4e78e6c31363290de465f29ce01971900999))
* **ui:** show only the notice while a page's feature is off ([#463](https://github.com/CedarLoom/app/issues/463)) ([cb5903d](https://github.com/CedarLoom/app/commit/cb5903def25d9ac6d657b868a5f540fb3d720164))


### Bug fixes

* **ui:** pin sidebar footer, scroll nav area, and simplify GitHub link ([#465](https://github.com/CedarLoom/app/issues/465)) ([94aa7fe](https://github.com/CedarLoom/app/commit/94aa7fe948f38802e6cb756cf9107d47ee156bc5))
* **ui:** rank a palette query's run of letters above letters strewn over words ([#482](https://github.com/CedarLoom/app/issues/482)) ([24646c6](https://github.com/CedarLoom/app/commit/24646c6b0b7a89d8dd6956650c996db53859dec6))

## [0.18.0](https://github.com/CedarLoom/app/compare/v0.17.0...v0.18.0) (2026-12-17)


### Features

* **ui:** add Plugins page with Installed, Approved, and Add from URL tabs ([#452](https://github.com/CedarLoom/app/issues/452)) ([1b947b7](https://github.com/CedarLoom/app/commit/1b947b75d057764f483f1421d0726304676d4ef9))


### Bug fixes

* **ci:** pin gates workflow without Docker Hub pulls and mirror devcontainer images ([#457](https://github.com/CedarLoom/app/issues/457)) ([7aa0fac](https://github.com/CedarLoom/app/commit/7aa0fac41a92994fbb24f76511506b8276caf669))

## [0.17.0](https://github.com/CedarLoom/app/compare/v0.16.0...v0.17.0) (2026-12-16)


### Features

* **ui:** owner-grouped repo lists, GitHub footer, release notes and command palette ([#451](https://github.com/CedarLoom/app/issues/451)) ([84464f3](https://github.com/CedarLoom/app/commit/84464f36b91f5e0a2d409f3f74210a82be434faa))

## [0.16.0](https://github.com/CedarLoom/app/compare/v0.15.0...v0.16.0) (2026-12-16)


### Features

* **health:** exclude planned watcher stops from downtime and restarts ([#436](https://github.com/CedarLoom/app/issues/436)) ([81d38d5](https://github.com/CedarLoom/app/commit/81d38d519a5b61f711df8388c6929e15ae5b9773))
* **ui:** app-wide top bar with watcher, ownerAsk, usage and bell, and the sidebar logo ([#437](https://github.com/CedarLoom/app/issues/437)) ([983eb67](https://github.com/CedarLoom/app/commit/983eb67f36e1fd89fc1ee1757ad536fb09997513))
* **ui:** extension actions ask first, and extension settings use schema forms ([#440](https://github.com/CedarLoom/app/issues/440)) ([508448e](https://github.com/CedarLoom/app/commit/508448ee72444557d0ac21a0590ef44375049207))
* **ui:** Inbox view by owner and repository, bell drawer, Home chips and sidebar GitHub links ([#449](https://github.com/CedarLoom/app/issues/449)) ([b7de03f](https://github.com/CedarLoom/app/commit/b7de03f595d713f19d3580f998f507a331f59a21))
* **ui:** serialize setting saves, allow empty strings by schema, and add map editor ([#448](https://github.com/CedarLoom/app/issues/448)) ([99c4c0c](https://github.com/CedarLoom/app/commit/99c4c0c312bf19871a909ce4d0ac44eb7141a3c7))


### Bug fixes

* **ui:** keep swapping panels, filter buttons and live counts in fixed slots with zero layout shift ([#450](https://github.com/CedarLoom/app/issues/450)) ([747d3b2](https://github.com/CedarLoom/app/commit/747d3b2a516fc1e158d8a42e3034f22560c91ab1))

## [0.15.0](https://github.com/CedarLoom/app/compare/v0.14.0...v0.15.0) (2026-12-16)


### Features

* **ui:** extension views at /x/&lt;id&gt;/&lt;view&gt;, drawn from data by kind ([#435](https://github.com/CedarLoom/app/issues/435)) ([0e7e97b](https://github.com/CedarLoom/app/commit/0e7e97bf771720270a71587bdb9c43fd6d1a7577))

## [0.14.0](https://github.com/CedarLoom/app/compare/v0.13.0...v0.14.0) (2026-12-16)


### Features

* name the needed CLI or app version and offer an update button on mismatch ([#408](https://github.com/CedarLoom/app/issues/408)) ([eb50919](https://github.com/CedarLoom/app/commit/eb5091952f64abb869e7bddec456e8eb00c8adc5))
* **ui:** dense Health Resources overview with memory ring gauge ([#421](https://github.com/CedarLoom/app/issues/421)) ([d4b45d9](https://github.com/CedarLoom/app/commit/d4b45d9da8dbc5bce694e6549a051c6f35b1a042))

## [0.13.0](https://github.com/CedarLoom/app/compare/v0.12.0...v0.13.0) (2026-12-16)


### Features

* **ui:** a fix button on every warning or row that has one ([#428](https://github.com/CedarLoom/app/issues/428)) ([5478748](https://github.com/CedarLoom/app/commit/54787480e2f7935846930bb8a0e81e5ecea6d273))
* **ui:** add a factory map of every task on Home ([#431](https://github.com/CedarLoom/app/issues/431)) ([297e8d7](https://github.com/CedarLoom/app/commit/297e8d7041924358bbbf2cc7ce7b70e709698317))
* **ui:** add tokens, error rate, sessions, last use and sort to usage calls table ([#417](https://github.com/CedarLoom/app/issues/417)) ([ef9175d](https://github.com/CedarLoom/app/commit/ef9175d0c8a0a3cb4ef52b3fb83624a6235695b2))
* **ui:** compact feature switches with toggles on Settings Features tab ([#416](https://github.com/CedarLoom/app/issues/416)) ([6c26cf0](https://github.com/CedarLoom/app/commit/6c26cf02c0165aa57d97a1b675a943fe90990867))
* **ui:** details pages for scored tasks, mishaps, held starts and tool rows ([#414](https://github.com/CedarLoom/app/issues/414)) ([8e65427](https://github.com/CedarLoom/app/commit/8e65427c4d2586f552da6fb7f0dd1b2c6ca90b12))
* **ui:** editable Config tab with agent sub tabs and set recommended ([#426](https://github.com/CedarLoom/app/issues/426)) ([4fc1553](https://github.com/CedarLoom/app/commit/4fc1553c7b61c851b6c60cdfc0108c08da45f2ba))
* **ui:** grouped home warnings with status pills ([#411](https://github.com/CedarLoom/app/issues/411)) ([9e59639](https://github.com/CedarLoom/app/commit/9e59639870306ccb23265d69c2bcac39e08af9b9))
* **ui:** queue as a sortable, filterable table ([#419](https://github.com/CedarLoom/app/issues/419)) ([ff7da0b](https://github.com/CedarLoom/app/commit/ff7da0bdabdc710b29175d5b6dffe61453c300e7))
* **ui:** render Board as a repository by state matrix ([#432](https://github.com/CedarLoom/app/issues/432)) ([4d823a4](https://github.com/CedarLoom/app/commit/4d823a4f3854bdfb426231d43310726a39b06ee4))
* **ui:** render ownerAsk bypass notice as a compact header badge ([#415](https://github.com/CedarLoom/app/issues/415)) ([3cdd4bc](https://github.com/CedarLoom/app/commit/3cdd4bc018eb57b81059dfa6fde3954299e200f6))
* **ui:** schema-driven form with typed inputs and search on All settings ([#430](https://github.com/CedarLoom/app/issues/430)) ([e8bca38](https://github.com/CedarLoom/app/commit/e8bca389928c44a13f7620a55b7b2c99412995e4))


### Bug fixes

* **core:** read tasks and measures rows when job agent is null or omitted ([#424](https://github.com/CedarLoom/app/issues/424)) ([2579be6](https://github.com/CedarLoom/app/commit/2579be62e5488bae27ec395cd4dda9f14d6ba57a))
* **ui:** keep 24-hour resource history and mark gaps with start note ([#429](https://github.com/CedarLoom/app/issues/429)) ([40e7c12](https://github.com/CedarLoom/app/commit/40e7c1257bcbc5cf51f0594e3b0e0970ea6a4407))
* **ui:** show each task once on Board, recent Done only, and one last read line ([#410](https://github.com/CedarLoom/app/issues/410)) ([5b1651b](https://github.com/CedarLoom/app/commit/5b1651b62581ada5bbd384c30281a0a69c904434))


### Documentation

* **readme:** add Acknowledgements section ([#425](https://github.com/CedarLoom/app/issues/425)) ([2247086](https://github.com/CedarLoom/app/commit/2247086815a6dc561f796f62c11b95f7a128d8db))

## [0.12.0](https://github.com/CedarLoom/app/compare/v0.11.0...v0.12.0) (2026-12-16)


### ⚠ BREAKING CHANGES

* **ui:** a shorter sidebar with a phone drawer, and a 24-hour memory chart ([#390](https://github.com/CedarLoom/app/issues/390))

### Features

* **ui:** 24-hour compressor and free memory chart, and showcase screenshots ([#393](https://github.com/CedarLoom/app/issues/393)) ([2a2b5a3](https://github.com/CedarLoom/app/commit/2a2b5a397552c89ea624637943cafc36206d5e7a))
* **ui:** a Resources tab on Health with the CedarLoom total and a breakdown by component ([#388](https://github.com/CedarLoom/app/issues/388)) ([3c0a8be](https://github.com/CedarLoom/app/commit/3c0a8be152e6e7f46a28fd73046cfa4a983071f3))
* **ui:** a shorter sidebar with a phone drawer, and a 24-hour memory chart ([#390](https://github.com/CedarLoom/app/issues/390)) ([eb1e6f7](https://github.com/CedarLoom/app/commit/eb1e6f7f27aeae3530f2180af45cf5a4156f6997))
* **ui:** filter Kaizen scores by repository scope ([#392](https://github.com/CedarLoom/app/issues/392)) ([64effb0](https://github.com/CedarLoom/app/commit/64effb0002deb5c188f04fc5bb1efef89fe24ee4))

## [0.11.0](https://github.com/CedarLoom/app/compare/v0.10.0...v0.11.0) (2026-12-15)


### Features

* **ui:** add Score action with token confirmation and tune and scorer tokens ([#386](https://github.com/CedarLoom/app/issues/386)) ([d110f27](https://github.com/CedarLoom/app/commit/d110f279c7f1df65d200429962024a9983798ccc))

## [0.10.0](https://github.com/CedarLoom/app/compare/v0.9.0...v0.10.0) (2026-12-15)


### ⚠ BREAKING CHANGES

* read agent from the cedarloom CLI in place of host ([#358](https://github.com/CedarLoom/app/issues/358))
* retire the standalone site, whose docs live on the CedarLoom site ([#355](https://github.com/CedarLoom/app/issues/355))

### Features

* Changes shows the changes of a watched clone outside a Git repository ([#362](https://github.com/CedarLoom/app/issues/362)) ([95afccc](https://github.com/CedarLoom/app/commit/95afccc2ac8678b1655a65d754f7748a2c501718))
* read agent from the cedarloom CLI in place of host ([#358](https://github.com/CedarLoom/app/issues/358)) ([0a238a8](https://github.com/CedarLoom/app/commit/0a238a80f3e157c16bfef764d3bfa7a2c20a069e))
* **ui:** a Choices made for you view, Home rows for the last day's and a banner while ownerAsk is bypass ([#361](https://github.com/CedarLoom/app/issues/361)) ([8f440e9](https://github.com/CedarLoom/app/commit/8f440e96657810f75530777d530b55bd749e4fc7))
* **ui:** a Features tab on Settings switches CedarLoom features on and off ([#352](https://github.com/CedarLoom/app/issues/352)) ([b96f8a3](https://github.com/CedarLoom/app/commit/b96f8a3ce6a53c55473c3e9ebceb8bf2ffa489a4))
* **ui:** every setting of cedarloom's config schema is editable in Settings ([#359](https://github.com/CedarLoom/app/issues/359)) ([645e9c8](https://github.com/CedarLoom/app/commit/645e9c82af99348a1d1c6d5b1a99e4cbbef0ec1b))


### Bug fixes

* **use-cases:** report cut-off bench runs, name backup causes, and add mutation-gap tests ([#365](https://github.com/CedarLoom/app/issues/365)) ([b6ac66a](https://github.com/CedarLoom/app/commit/b6ac66a010a27dd6da62809e027a9ae71e935353))


### Documentation

* **agents:** keep AGENTS.md to the rules, area detail in docs/agents ([#384](https://github.com/CedarLoom/app/issues/384)) ([1f4d19a](https://github.com/CedarLoom/app/commit/1f4d19aa221481c5451d3088a1012f8bc72930ed))
* **agents:** keep AGENTS.md under 800 words and move detail to docs/agents ([#385](https://github.com/CedarLoom/app/issues/385)) ([bd386f1](https://github.com/CedarLoom/app/commit/bd386f1f0ee5d04ac49ccc2dc76d3fad2bb40f24))


### Chores

* retire the standalone site, whose docs live on the CedarLoom site ([#355](https://github.com/CedarLoom/app/issues/355)) ([d7485a6](https://github.com/CedarLoom/app/commit/d7485a6ce62ce439b20bb1667a2be71dbb40d886))

## [0.9.0](https://github.com/CedarLoom/app/compare/v0.8.0...v0.9.0) (2026-12-14)


### ⚠ BREAKING CHANGES

* read sessionProvider from the cedarloom CLI in place of runtime ([#343](https://github.com/CedarLoom/app/issues/343))

### Features

* **app:** Home and the Board show a job set aside after a long wait ([#342](https://github.com/CedarLoom/app/issues/342)) ([d5fecfe](https://github.com/CedarLoom/app/commit/d5fecfe9125ed3c27d0817486a09880925aae30f))
* **app:** start in any folder, with the runs refused outside a Git repository ([#290](https://github.com/CedarLoom/app/issues/290)) ([dde47e7](https://github.com/CedarLoom/app/commit/dde47e7618221e30927cea9df90dfda979d2ffd1))
* batch 2 of 2026-12-14 (long lists, table cells) ([#335](https://github.com/CedarLoom/app/issues/335)) ([7d2435e](https://github.com/CedarLoom/app/commit/7d2435e322ee49ad0b3674ee73ca6df25e9aeebd))
* batch 3 of 2026-12-14 (empty views explain themselves) ([#336](https://github.com/CedarLoom/app/issues/336)) ([000dc0a](https://github.com/CedarLoom/app/commit/000dc0af40b733ba00b0d8fad73ab090564000ee))
* batch 4 of 2026-12-14 (job usage caps on the work board) ([#337](https://github.com/CedarLoom/app/issues/337)) ([483aa4b](https://github.com/CedarLoom/app/commit/483aa4ba21b512d290c8ba7dd1dee28a92fc4b66))
* batch 5 of 2026-12-14 (feature notice picks the config scope) ([#338](https://github.com/CedarLoom/app/issues/338)) ([ba3d6ca](https://github.com/CedarLoom/app/commit/ba3d6cad025cbc786ae8bb56e7a72c43318fde24))
* batch 6 of 2026-12-14 (views share one query cache) ([#339](https://github.com/CedarLoom/app/issues/339)) ([5ef6db7](https://github.com/CedarLoom/app/commit/5ef6db74b4c0054e2b757ebec2a050e241a2777f))
* batch 7 of 2026-12-14 (Kaizen, Health logs, usage and uptime) ([#340](https://github.com/CedarLoom/app/issues/340)) ([531ae59](https://github.com/CedarLoom/app/commit/531ae59d2ef757ff9132999512d386b2217cac29))
* batch 8 of 2026-12-14 (failure reasons on Tasks and Home) ([#341](https://github.com/CedarLoom/app/issues/341)) ([a8541f7](https://github.com/CedarLoom/app/commit/a8541f7d8fe245fe3d9ffa0f338f8341568907fc))
* batch of 2026-12-14 (Home tiles, Health, charts, remembered reads) ([#332](https://github.com/CedarLoom/app/issues/332)) ([2a0fba7](https://github.com/CedarLoom/app/commit/2a0fba7c3185f2c348bc51cc67a290635155ae5b))
* read sessionProvider from the cedarloom CLI in place of runtime ([#343](https://github.com/CedarLoom/app/issues/343)) ([b002863](https://github.com/CedarLoom/app/commit/b002863a32ef6fd89604976b20bea744812a2f02))
* **ui:** a Health view of the watcher, its limits and the failing checks ([#331](https://github.com/CedarLoom/app/issues/331)) ([dd263e6](https://github.com/CedarLoom/app/commit/dd263e61de0ebab0a48867285fad58e4eb7bc6fc))
* **ui:** a task route, filters in the address and cleaner charts ([#356](https://github.com/CedarLoom/app/issues/356)) ([b359381](https://github.com/CedarLoom/app/commit/b359381ea98e46bd0560fad74522ec0fb931614c))
* **ui:** a Usage report view drawn from cedarloom report --json ([#295](https://github.com/CedarLoom/app/issues/295)) ([720bc65](https://github.com/CedarLoom/app/commit/720bc6565648cd94333b3756a9f9e0c8758318fd))
* **ui:** Add to bench picks a suite and scope and shows why the task is a candidate ([#345](https://github.com/CedarLoom/app/issues/345)) ([bb6b7c5](https://github.com/CedarLoom/app/commit/bb6b7c511c34e3b1d6f890fad0a9ce996d3a584b))
* **ui:** Home at / opens with a verdict and the problems that need the owner ([#329](https://github.com/CedarLoom/app/issues/329)) ([707904e](https://github.com/CedarLoom/app/commit/707904e26e983f734308935cc63206802ef0e5c4))
* **ui:** show where task time went on Flow ([#344](https://github.com/CedarLoom/app/issues/344)) ([0018640](https://github.com/CedarLoom/app/commit/001864082c6c125d17d9f9173a776a242df4618b))
* **ui:** the Runs view is named Changes, with its API under /api/changes ([#326](https://github.com/CedarLoom/app/issues/326)) ([bb32bac](https://github.com/CedarLoom/app/commit/bb32bac16332753d79f1ba74f54be7d22a9864c0))
* **ui:** the Scores tab names the phases that cost the task score its points ([#346](https://github.com/CedarLoom/app/issues/346)) ([cd3b907](https://github.com/CedarLoom/app/commit/cd3b907767d6203202c92e11c4caa4303387024f))


### Bug Fixes

* **agents:** read cedarloom 0.36.0 config show, and name the field and versions of an unreadable shape ([#293](https://github.com/CedarLoom/app/issues/293)) ([81d2d84](https://github.com/CedarLoom/app/commit/81d2d8478930d8eef183fde4c7f974bff748c987))
* **ui:** 3:1 control borders, text tokens, coarse-pointer targets and reduced motion ([#357](https://github.com/CedarLoom/app/issues/357)) ([44908e3](https://github.com/CedarLoom/app/commit/44908e3718a616f9cc2206da856eabdd87c25770))


### Performance Improvements

* **ui:** Board asks for its three reads together and shows the lanes before the owner steps ([#327](https://github.com/CedarLoom/app/issues/327)) ([9dae63f](https://github.com/CedarLoom/app/commit/9dae63ffca9ac8890733ce44010fdca0e0a0ffbf))

## [0.8.0](https://github.com/CedarLoom/app/compare/v0.7.0...v0.8.0) (2026-12-13)


### Features

* **app:** slow reads answer at once with their last answer and its age ([#280](https://github.com/CedarLoom/app/issues/280)) ([2315a49](https://github.com/CedarLoom/app/commit/2315a49987891ffeb4b97723e50369d8268baa05))
* **core:** keep the limits and held-start fields the CLI prints ([#278](https://github.com/CedarLoom/app/issues/278)) ([622bb01](https://github.com/CedarLoom/app/commit/622bb01bc25b14a15b5ffb11162879681175e694))
* Cost and Flow follow the repository filter ([#256](https://github.com/CedarLoom/app/issues/256)) ([d8b81ec](https://github.com/CedarLoom/app/commit/d8b81ec4d2a04614624be785bfcb93c621d1bf37))
* **site:** take the new shared top bar, and show the Board on the docs home page ([#275](https://github.com/CedarLoom/app/issues/275)) ([7d1406b](https://github.com/CedarLoom/app/commit/7d1406b83cd8333334a11f9301ee0a062f0bc1eb))
* **site:** take the shared top bar entry Integrations ([#279](https://github.com/CedarLoom/app/issues/279)) ([605bfc0](https://github.com/CedarLoom/app/commit/605bfc084bfad5ae9a008d5466e05059c9fde924))
* **site:** take the shared top bar of Home, Workflow, CLI, App, Directory and Plugins ([#277](https://github.com/CedarLoom/app/issues/277)) ([158fec0](https://github.com/CedarLoom/app/commit/158fec07c4ce1bb1b2e5ffae71da615f660451f1))
* **ui:** a filter by organization and repository for the work views ([#255](https://github.com/CedarLoom/app/issues/255)) ([6bd0f29](https://github.com/CedarLoom/app/commit/6bd0f29724d575892854564e01943ccf23a08e5d))


### Bug Fixes

* **ui:** the theme switch names the theme it switches to ([#253](https://github.com/CedarLoom/app/issues/253)) ([bb22456](https://github.com/CedarLoom/app/commit/bb22456e7841bcf4aada17df58e4b36f44f42ebb))

## [0.7.0](https://github.com/CedarLoom/app/compare/v0.6.0...v0.7.0) (2026-12-13)


### Features

* **ui:** a Bench view of pass rate against tokens per solved task ([#248](https://github.com/CedarLoom/app/issues/248)) ([b38e6a9](https://github.com/CedarLoom/app/commit/b38e6a92da9318112eeee423c95a5650b43b2094))
* **ui:** a Cost view of tokens per merged change per host, model and job kind ([#244](https://github.com/CedarLoom/app/issues/244)) ([96fdc30](https://github.com/CedarLoom/app/commit/96fdc30909fe0b3fab457d08793cb75f2119ba2b))
* **ui:** a Flow tab of cycle times, owner touches and jobs by kind ([#245](https://github.com/CedarLoom/app/issues/245)) ([616bbcc](https://github.com/CedarLoom/app/commit/616bbcc5b2012c22730c4fc7abd6a372ac789559))

## [0.6.0](https://github.com/CedarLoom/app/compare/v0.5.0...v0.6.0) (2026-12-12)


### Features

* **ui:** a Work board of ready, running, review and done work ([#243](https://github.com/CedarLoom/app/issues/243)) ([0659465](https://github.com/CedarLoom/app/commit/0659465dc55c278553cb77e11d88cec839087e20))


### Bug Fixes

* **deps:** let Dependabot move the Mantine pair together ([#238](https://github.com/CedarLoom/app/issues/238)) ([c26b6eb](https://github.com/CedarLoom/app/commit/c26b6eb65c8f1a50460ba6ef3555e0d0d9c0a941))

## [0.5.0](https://github.com/CedarLoom/app/compare/v0.4.0...v0.5.0) (2026-12-11)


### Features

* **ui:** an Agents view of each model role and each scheduled run ([#236](https://github.com/CedarLoom/app/issues/236)) ([719c083](https://github.com/CedarLoom/app/commit/719c08362e4af46426f5f8f8c99ef57a4118cd73))

## [0.4.0](https://github.com/CedarLoom/app/compare/v0.3.0...v0.4.0) (2026-12-11)


### Features

* **ui:** a task page shows a timeline per role, with scores, artifacts and metadata ([#235](https://github.com/CedarLoom/app/issues/235)) ([5be91ca](https://github.com/CedarLoom/app/commit/5be91cadd3fd1607c05c9dc8d39e606af922a915))
* **ui:** views that read at a glance: tiles, badges, relative times and grouped navigation ([#223](https://github.com/CedarLoom/app/issues/223)) ([7b1cd0f](https://github.com/CedarLoom/app/commit/7b1cd0f47be42b1a835ee342db012ac1dae1a337))

## [0.3.0](https://github.com/CedarLoom/app/compare/v0.2.0...v0.3.0) (2026-12-10)


### ⚠ BREAKING CHANGES

* remove the workflow viewer and the cl-workflow plugin locator ([#203](https://github.com/CedarLoom/app/issues/203))

### Features

* a Tasks dashboard with scores, phase timelines and trends ([#214](https://github.com/CedarLoom/app/issues/214)) ([9e8af70](https://github.com/CedarLoom/app/commit/9e8af706a9f29d1c5cca14ac6ab932965e904a8f))
* dashboards for the watcher, the start queue, owner steps and setup checks ([#211](https://github.com/CedarLoom/app/issues/211)) ([fa8619c](https://github.com/CedarLoom/app/commit/fa8619c4e7860274b27f5ee6ac63866ed88d9d63))
* show CedarLoom's host config, owner steps and shortcuts ([#210](https://github.com/CedarLoom/app/issues/210)) ([972f350](https://github.com/CedarLoom/app/commit/972f3500cf6c373d1c795a0af7eb726794c6fd06))


### Bug Fixes

* **deps:** bump css-what from 6.2.2 to 8.1.0 ([#212](https://github.com/CedarLoom/app/issues/212)) ([a13b7bc](https://github.com/CedarLoom/app/commit/a13b7bcc765c30c076611c9f99ed0c72f9b573f4))
* **release:** publish in the environment npm that the trusted publisher names ([#206](https://github.com/CedarLoom/app/issues/206)) ([606994f](https://github.com/CedarLoom/app/commit/606994f1afc749e74ad8fabb5f0b3b257bb9332c))
* **typos:** leave the generated CHANGELOG.md out of the spelling check ([#213](https://github.com/CedarLoom/app/issues/213)) ([e7e9f09](https://github.com/CedarLoom/app/commit/e7e9f09f4b53dcbc03b4ba16bff7a7b87b7481f7))


### Code Refactoring

* remove the workflow viewer and the cl-workflow plugin locator ([#203](https://github.com/CedarLoom/app/issues/203)) ([11562ba](https://github.com/CedarLoom/app/commit/11562ba407e76a06bd9ab67035b7e430a698d35d))

## [0.2.0](https://github.com/CedarLoom/app/compare/v0.1.0...v0.2.0) (2026-12-09)


### ⚠ BREAKING CHANGES

* require Node.js 26, the line CI tests ([#161](https://github.com/CedarLoom/app/issues/161))
* stop publishing the cedarloom command line from this repository ([#160](https://github.com/CedarLoom/app/issues/160))

### Features

* ship German catalogs beside English, chosen by the locale ([#163](https://github.com/CedarLoom/app/issues/163)) ([92cfaa3](https://github.com/CedarLoom/app/commit/92cfaa33e204dcc58afa09d67c78fc2af48da421))
* **site:** use the shared CedarLoom top bar from brand/sites.json ([#176](https://github.com/CedarLoom/app/issues/176)) ([df97feb](https://github.com/CedarLoom/app/commit/df97feb700d13afa86edaed954086a8172291d72))
* stop publishing the cedarloom command line from this repository ([#160](https://github.com/CedarLoom/app/issues/160)) ([66df570](https://github.com/CedarLoom/app/commit/66df5708f5f33987eac60f8c33fc1e2a7c34a516))
* **ui:** route the views by URL with TanStack Router ([#165](https://github.com/CedarLoom/app/issues/165)) ([8702cb9](https://github.com/CedarLoom/app/commit/8702cb93924f62e0db583ac7c1814d8f1ddc4540))
* **ui:** show each run step's diff in the Runs view ([#166](https://github.com/CedarLoom/app/issues/166)) ([8e1d358](https://github.com/CedarLoom/app/commit/8e1d358a6fe814ce990b8c353e121f2d87c5a664))
* **ui:** undo a run from the Runs view, with a preview that changes nothing ([#164](https://github.com/CedarLoom/app/issues/164)) ([bdbfdcc](https://github.com/CedarLoom/app/commit/bdbfdccf93514696542911bf98324aceb66fc847))


### Bug Fixes

* add the German messages missing from core and ui ([#168](https://github.com/CedarLoom/app/issues/168)) ([eb79e57](https://github.com/CedarLoom/app/commit/eb79e570d823be8cc22fd73fe033f62d3b12c0f3))
* **deps:** bump websocket-driver from 0.7.5 to 0.8.3 in /site ([#158](https://github.com/CedarLoom/app/issues/158)) ([04c2a76](https://github.com/CedarLoom/app/commit/04c2a76e5aaf4b163d33674367dc4de2ad74cb67))
* open every listed workflow definition and drop dead branches ([#162](https://github.com/CedarLoom/app/issues/162)) ([3044483](https://github.com/CedarLoom/app/commit/304448331fee07bf201a551b8ff293086c6948c6))
* require Node.js 26, the line CI tests ([#161](https://github.com/CedarLoom/app/issues/161)) ([a6d25a4](https://github.com/CedarLoom/app/commit/a6d25a49a483454da1e1ef6f422ed19126d0fcbe))
* **site:** show the guide sidebar on the home page ([#186](https://github.com/CedarLoom/app/issues/186)) ([37550a3](https://github.com/CedarLoom/app/commit/37550a32d9222b10d5a1c4d91ee62b4593e47b4d))
* **site:** take the new shared top bar from brand/sites.json ([#195](https://github.com/CedarLoom/app/issues/195)) ([1573c9b](https://github.com/CedarLoom/app/commit/1573c9b17a60099732b7feebdcd6d8d1e108ca76))

## 0.1.0 (2026-12-02)


### ⚠ BREAKING CHANGES

* license under MIT ([#87](https://github.com/CedarLoom/app/issues/87))

### Features

* **app:** add cedarloom-app with the local server and its session security ([#9](https://github.com/CedarLoom/app/issues/9)) ([2196e1d](https://github.com/CedarLoom/app/commit/2196e1d3defb6b0a05301360ea59aa516b7a5c0d))
* **app:** add the runs, undo and doctor routes with an OpenAPI document and Schemathesis ([#11](https://github.com/CedarLoom/app/issues/11)) ([1d6e471](https://github.com/CedarLoom/app/commit/1d6e471eef020a172dbed39b6c1bc0f18cf67dd2))
* **app:** serve the built UI from dist/ui ([#12](https://github.com/CedarLoom/app/issues/12)) ([0824259](https://github.com/CedarLoom/app/commit/0824259b104a1c5ff32703cddaf935b30b0ead6d))
* **app:** serve the workflow definitions over the API ([#63](https://github.com/CedarLoom/app/issues/63)) ([569f852](https://github.com/CedarLoom/app/commit/569f85230b53757e8227b3bd7d68f09a5b1da0ff))
* **cli:** add runs list, runs show, undo and doctor ([#8](https://github.com/CedarLoom/app/issues/8)) ([b267a24](https://github.com/CedarLoom/app/commit/b267a242afb8f520d3d0ce8a6cc8e5a999b2dda4))
* **cli:** add workflows generate with plan, apply and undo ([#18](https://github.com/CedarLoom/app/issues/18)) ([d13ca0c](https://github.com/CedarLoom/app/commit/d13ca0c31e81001168d9afc0609f4812990df955))
* **cli:** add workflows list, show and validate ([#17](https://github.com/CedarLoom/app/issues/17)) ([8d4be90](https://github.com/CedarLoom/app/commit/8d4be90a0739d122569bc560a66421eb38e1a578))
* **cli:** add workflows new ([#27](https://github.com/CedarLoom/app/issues/27)) ([a825e46](https://github.com/CedarLoom/app/commit/a825e46f1211bac30c02647f9d8c7328fa3321af))
* **cli:** add workflows off and on ([#37](https://github.com/CedarLoom/app/issues/37)) ([09e5a4e](https://github.com/CedarLoom/app/commit/09e5a4e2215ea4ee68c6931e45117ccc8211bdbe))
* **cli:** bots plan, inbox and runs state as read-only JSON views ([#104](https://github.com/CedarLoom/app/issues/104)) ([08f10ff](https://github.com/CedarLoom/app/commit/08f10ff81530524fad431bb766c917a2a442fc42))
* **cli:** edit project workflows with workflows add, move, remove and set ([#36](https://github.com/CedarLoom/app/issues/36)) ([2ab7038](https://github.com/CedarLoom/app/commit/2ab703812b32f1e6511804a0b8d3e56bb0183529))
* **core:** add canonical JSON, plan and run schemas, and message codes ([#4](https://github.com/CedarLoom/app/issues/4)) ([0cae9f4](https://github.com/CedarLoom/app/commit/0cae9f4e78ddfbf363b670df54f333993a320718))
* **doctor:** check workflow definitions and their generated files ([#15](https://github.com/CedarLoom/app/issues/15)) ([8816e2e](https://github.com/CedarLoom/app/commit/8816e2e93816d62565060f610e210a1fec1fc09a))
* locate the cl-workflow plugin and check its trust in doctor ([#14](https://github.com/CedarLoom/app/issues/14)) ([9605ed1](https://github.com/CedarLoom/app/commit/9605ed1e1c075e17ed9abb478fe418799edaffa2))
* **site:** take the CedarLoom site design and link the other sites ([#114](https://github.com/CedarLoom/app/issues/114)) ([6f9f02d](https://github.com/CedarLoom/app/commit/6f9f02db7939b41457b0133d2baa996c07ca1f27))
* **ui:** add the web UI shell with the Doctor, Runs and Workflows views ([#65](https://github.com/CedarLoom/app/issues/65)) ([050c4da](https://github.com/CedarLoom/app/commit/050c4dabb77e7a09cecc3496e8eba9595a6c5512))
* **ui:** brand tokens on the shared base palette with Albert Sans ([#97](https://github.com/CedarLoom/app/issues/97)) ([d926418](https://github.com/CedarLoom/app/commit/d9264180ea940c3ede8aa461e1d6bd7a26f53642))
* **use-cases:** add the run store on node:sqlite ([#5](https://github.com/CedarLoom/app/issues/5)) ([575db4f](https://github.com/CedarLoom/app/commit/575db4f6201eefbf9912ced2c9e508c4d918b1b3))
* **use-cases:** agent home writes as runs under a fixed root ([#110](https://github.com/CedarLoom/app/issues/110)) ([5108e30](https://github.com/CedarLoom/app/commit/5108e30894f152edc7f8bbc45fba155aa96c5793))
* **use-cases:** crash-ordered apply and recovery ([#6](https://github.com/CedarLoom/app/issues/6)) ([5d0447e](https://github.com/CedarLoom/app/commit/5d0447e87f610831081c4104669b37d4ecdc8880))
* **use-cases:** name the generator's stop reason and keep no temp folder on a signal ([#40](https://github.com/CedarLoom/app/issues/40)) ([ca54286](https://github.com/CedarLoom/app/commit/ca54286b728c12a7eb5296cc470490c4a2624feb))
* **use-cases:** record step outcome, file mode and made folders for undo ([#31](https://github.com/CedarLoom/app/issues/31)) ([2507d1f](https://github.com/CedarLoom/app/commit/2507d1fc46a24bc937df7851f48f8f176cc2b749))
* **use-cases:** undo a run as a run of its own ([#7](https://github.com/CedarLoom/app/issues/7)) ([355be42](https://github.com/CedarLoom/app/commit/355be4254a60ac19174d523d0558f6d9c94b9505))


### Bug Fixes

* **app:** answer a path id over the router limit with 400 ([#16](https://github.com/CedarLoom/app/issues/16)) ([65e9290](https://github.com/CedarLoom/app/commit/65e92901fc2ecabcf5fab6f2a4989aa0d45c80ec))
* **app:** bind error code, --help and --version, --port value parsing ([#24](https://github.com/CedarLoom/app/issues/24)) ([6983a66](https://github.com/CedarLoom/app/commit/6983a66b98720281fa03f382866515eaa293194d))
* **app:** close refused connections, answer socket errors in order, 404 for unreadable UI files ([#50](https://github.com/CedarLoom/app/issues/50)) ([4e24647](https://github.com/CedarLoom/app/commit/4e246473bdfbfc9c63009fa1b1ca73b4b7cc5eb0))
* **app:** open a user-only redirect page instead of passing the session token to the opener ([#10](https://github.com/CedarLoom/app/issues/10)) ([dddbd3d](https://github.com/CedarLoom/app/commit/dddbd3d4880363f3a48d5eb8f59cd7284422a02f))
* **app:** place the redirect page under the project root and harden the entry ([#56](https://github.com/CedarLoom/app/issues/56)) ([258b647](https://github.com/CedarLoom/app/commit/258b6477e9f41ed971f907fd92127fa025e269ac))
* **app:** refusal bodies for socket-level errors and typed store faults ([#26](https://github.com/CedarLoom/app/issues/26)) ([e3f3d89](https://github.com/CedarLoom/app/commit/e3f3d899dd97836d1d0e279fc0a6740cc0f67193))
* **app:** serve /assets only from the assets folder and sweep stale redirect folders ([#23](https://github.com/CedarLoom/app/issues/23)) ([eecc2ab](https://github.com/CedarLoom/app/commit/eecc2ab2a8d1d8366f13656609924d4d9289e12a))
* **app:** sweep only pages this app wrote and keep the current one ([#45](https://github.com/CedarLoom/app/issues/45)) ([7a17728](https://github.com/CedarLoom/app/commit/7a177285b2638a7a7c5b1b7e44e97b53864ebc89))
* **cli:** escape control characters in --json documents and crash stacks ([#30](https://github.com/CedarLoom/app/issues/30)) ([19047dd](https://github.com/CedarLoom/app/commit/19047dd2065f8b902a6a4895351ed2343d809f6f))
* **cli:** escape crash stacks, refuse a removed working folder and tighten the argument rules ([#48](https://github.com/CedarLoom/app/issues/48)) ([e633902](https://github.com/CedarLoom/app/commit/e633902d2fb45770b2a3b5638fd9735c8317d4c6))
* **cli:** reject surplus words and flag conflicts; correct "Nothing was changed" texts ([#41](https://github.com/CedarLoom/app/issues/41)) ([925a1a4](https://github.com/CedarLoom/app/commit/925a1a42b306bb244558aec3ef0864459c6de6d2))
* **cli:** resolve the project root strictly and keep the process entry crash-safe ([#39](https://github.com/CedarLoom/app/issues/39)) ([40dadb7](https://github.com/CedarLoom/app/commit/40dadb71fb2943d40ebdcd3744929de8dc6246ea))
* **cli:** review follow-ups for escapes, store lookup and packing ([#81](https://github.com/CedarLoom/app/issues/81)) ([9a356d2](https://github.com/CedarLoom/app/commit/9a356d29683e7c21d52c5e4af417a6c1dfd8963b))
* **core:** refuse workflow names whose files would pass 255 bytes ([#53](https://github.com/CedarLoom/app/issues/53)) ([d45a633](https://github.com/CedarLoom/app/commit/d45a633b0b9561def364ad0b5490fbfee9b1e57f))
* escape the app bin's fallback and hold the store folder refusal in one function ([#82](https://github.com/CedarLoom/app/issues/82)) ([8fe098c](https://github.com/CedarLoom/app/commit/8fe098cabcc7992a7cb2e3e437d5d6a3acd07b9f))
* **packed:** install the lockfile's zod in the packed check ([#19](https://github.com/CedarLoom/app/issues/19)) ([41e132d](https://github.com/CedarLoom/app/commit/41e132d92820812bd547508305a6e1e0630865cb))
* refuse Windows-altered names and tell apart file spellings that name one file ([#64](https://github.com/CedarLoom/app/issues/64)) ([e75bf28](https://github.com/CedarLoom/app/commit/e75bf285ad8841fa520c164e97494d8700dc1659))
* reword messages and report the files a rename keeps ([#60](https://github.com/CedarLoom/app/issues/60)) ([ca59295](https://github.com/CedarLoom/app/commit/ca59295190ab7418982c889b759947e6d374e9d4))
* **use-cases:** bound every project file read and refuse a path below a file as such ([#55](https://github.com/CedarLoom/app/issues/55)) ([31c57c3](https://github.com/CedarLoom/app/commit/31c57c3ef5df9c3fa03aa19af5fe65e6e8232432))
* **use-cases:** bound the definition read and answer sockets and deep files alike ([#20](https://github.com/CedarLoom/app/issues/20)) ([9288a29](https://github.com/CedarLoom/app/commit/9288a2930d3adae13b131660681b785ef25be883))
* **use-cases:** give switch ownership only to writes the journal shows ([#52](https://github.com/CedarLoom/app/issues/52)) ([43d9cc8](https://github.com/CedarLoom/app/commit/43d9cc84ad1a2d9eca2fbf47d8914c71dd32ccf4))
* **use-cases:** keep the apply step inside the project root and map denied reads ([#51](https://github.com/CedarLoom/app/issues/51)) ([4166217](https://github.com/CedarLoom/app/commit/41662177c1277cae0e7d93c9ae4a7b1f574642f0))
* **use-cases:** precheck spelling clashes, portable names and the denying folder ([#57](https://github.com/CedarLoom/app/issues/57)) ([6cbd5fd](https://github.com/CedarLoom/app/commit/6cbd5fdbb891fe483cf731d8fbbb71f4c38e005b))
* **use-cases:** read definitions the same way in every verb ([#46](https://github.com/CedarLoom/app/issues/46)) ([2079912](https://github.com/CedarLoom/app/commit/2079912bea8671bfda6ec53d801d1db5f30f648a))
* **use-cases:** recovery and undo integrity on links, folders and denied reads ([#47](https://github.com/CedarLoom/app/issues/47)) ([3c9cd96](https://github.com/CedarLoom/app/commit/3c9cd96a97056065060ea81b5e696e12be6cdd67))
* **use-cases:** refuse a definition whose name differs from its file name ([#22](https://github.com/CedarLoom/app/issues/22)) ([027769d](https://github.com/CedarLoom/app/commit/027769d0fed29a35a69e3fe3667c8a91de83efd7))
* **use-cases:** refuse a path below a folder the app may not enter ([#38](https://github.com/CedarLoom/app/issues/38)) ([b510f57](https://github.com/CedarLoom/app/commit/b510f57a45b1171a068b0a6ba7024bf775f65f38))
* **use-cases:** refuse chains over two spellings and paths through a file before the first write ([#33](https://github.com/CedarLoom/app/issues/33)) ([104953d](https://github.com/CedarLoom/app/commit/104953ddf451817ef5caaf4fc9ff270af85781fc))
* **use-cases:** refuse volumes without hard links and narrow the putBack race ([#25](https://github.com/CedarLoom/app/issues/25)) ([2181143](https://github.com/CedarLoom/app/commit/21811439af153259401d3e82359e29502d88a6b9))
* **use-cases:** settle runs in one transaction and keep the run id on a step failure ([#21](https://github.com/CedarLoom/app/issues/21)) ([3c98c59](https://github.com/CedarLoom/app/commit/3c98c59de0e2f0655ba909638bb74cd2cd055cc0))
* **use-cases:** tighten workflow name checks ([#49](https://github.com/CedarLoom/app/issues/49)) ([20e863c](https://github.com/CedarLoom/app/commit/20e863c99c86ac71f2d17df9ba58788e72843c6d))


### Miscellaneous Chores

* license under MIT ([#87](https://github.com/CedarLoom/app/issues/87)) ([e4dbc1b](https://github.com/CedarLoom/app/commit/e4dbc1b496f79b3eef4999217e8832557b3377f0))
