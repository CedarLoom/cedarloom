# Changelog

## [0.3.0](https://github.com/CedarLoom/cedarloom/compare/cedarloom-workflow-v0.2.0...cedarloom-workflow-v0.3.0) (2026-12-01)


### ⚠ BREAKING CHANGES

* deliver the working rules and use their risk classes everywhere ([#373](https://github.com/CedarLoom/cedarloom/issues/373))
* **cl-orchestration:** merge only a head the reviewer bot approved on GitHub ([#369](https://github.com/CedarLoom/cedarloom/issues/369))
* **cl-orchestration:** fold cl-builder into the project bot ([#367](https://github.com/CedarLoom/cedarloom/issues/367))
* **cl-workflow:** stages only for scripted definitions, no test phase after the loop, no unreached runner branches ([#328](https://github.com/CedarLoom/cedarloom/issues/328))
* the project bot replaces the coordinator run ([#273](https://github.com/CedarLoom/cedarloom/issues/273))
* **cl-workflow:** set the model map's efforts from the effort sweep ([#231](https://github.com/CedarLoom/cedarloom/issues/231))
* **cl-workflow:** verify by running, guarded checks and a draft-first route ([#223](https://github.com/CedarLoom/cedarloom/issues/223))
* **cl-workflow:** pull request bodies and issues fill the template files ([#222](https://github.com/CedarLoom/cedarloom/issues/222))
* license under MIT ([#218](https://github.com/CedarLoom/cedarloom/issues/218))
* one model map and its resolver ([#214](https://github.com/CedarLoom/cedarloom/issues/214))
* the coordinator reads its policy from `cedarloom.json` at the repository root (`schemaVersion` 3, with `$schema` set to `https://cedarloom.github.io/cedarloom/schema/cedarloom.json`).
* require Claude Code 2.1.330 through engines in plugin.json ([#199](https://github.com/CedarLoom/cedarloom/issues/199))
* remove retired skills and legacy paths ([#137](https://github.com/CedarLoom/cedarloom/issues/137))
* **cl-workflow:** remove the optional status band ([#52](https://github.com/CedarLoom/cedarloom/issues/52))

### Features

* cedarloom.json replaces the policy file ([#209](https://github.com/CedarLoom/cedarloom/issues/209)) ([0fa35d5](https://github.com/CedarLoom/cedarloom/commit/0fa35d538bc3877c120b53619dbf3527e31b6890))
* **cl-orchestration:** builder, reviewer and maintain role bots ([#116](https://github.com/CedarLoom/cedarloom/issues/116)) ([07eccfd](https://github.com/CedarLoom/cedarloom/commit/07eccfd755f8f33fec95c85418e217c189698faa))
* **cl-orchestration:** cl-cleanup bot ([#365](https://github.com/CedarLoom/cedarloom/issues/365)) ([9ebebfa](https://github.com/CedarLoom/cedarloom/commit/9ebebfaf96b33f8929fe2a843cf8dc52f7276240))
* **cl-orchestration:** fold cl-builder into the project bot ([#367](https://github.com/CedarLoom/cedarloom/issues/367)) ([0c97863](https://github.com/CedarLoom/cedarloom/commit/0c97863d4fa696342df797390086ac87a57b0631))
* **cl-orchestration:** one bot per development stage in setup ([#80](https://github.com/CedarLoom/cedarloom/issues/80)) ([be7311b](https://github.com/CedarLoom/cedarloom/commit/be7311b4bd060edb68a722c430cbe68678fddb98))
* **cl-orchestration:** planner bot with owner-approved goal cards pinned by hash ([#333](https://github.com/CedarLoom/cedarloom/issues/333)) ([ea659b9](https://github.com/CedarLoom/cedarloom/commit/ea659b95639922f325327fbd67f94f7c290ba233))
* **cl-skills:** diagnose finds the cause of a bug before any fix ([#291](https://github.com/CedarLoom/cedarloom/issues/291)) ([de96031](https://github.com/CedarLoom/cedarloom/commit/de9603134700583bf9cb92e194d48d6582987239))
* **cl-skills:** grill runs the Settle interview on demand ([#292](https://github.com/CedarLoom/cedarloom/issues/292)) ([0f7d756](https://github.com/CedarLoom/cedarloom/commit/0f7d756e00f55664093f90d27aa24a169a4c6a5a))
* **cl-workflow:** /cl-workflow:lite for one-sentence changes ([#113](https://github.com/CedarLoom/cedarloom/issues/113)) ([17f549c](https://github.com/CedarLoom/cedarloom/commit/17f549c7e2270e7952098e2529b9dfd5d8df242c))
* **cl-workflow:** a question count for /cl-workflow:questions ([#65](https://github.com/CedarLoom/cedarloom/issues/65)) ([e536cc0](https://github.com/CedarLoom/cedarloom/commit/e536cc050614aeec13da9c68b5316e53f70739f4))
* **cl-workflow:** ask reads a bare number as minutes ([#90](https://github.com/CedarLoom/cedarloom/issues/90)) ([57d1538](https://github.com/CedarLoom/cedarloom/commit/57d1538afe1076ee237ad033432025ade3d0255d))
* **cl-workflow:** guides for tests and domain terms ([#281](https://github.com/CedarLoom/cedarloom/issues/281)) ([ca1b508](https://github.com/CedarLoom/cedarloom/commit/ca1b50858661a5ea4356ec5922584cb75fc11eed))
* **cl-workflow:** hide the workflow skill from the slash menu ([#99](https://github.com/CedarLoom/cedarloom/issues/99)) ([071dca2](https://github.com/CedarLoom/cedarloom/commit/071dca2fb23bcad62da2938d7deab1b560238b8b))
* **cl-workflow:** maintainability rule for agents and reviews ([#79](https://github.com/CedarLoom/cedarloom/issues/79)) ([eb01f35](https://github.com/CedarLoom/cedarloom/commit/eb01f359aba0fabae558ed053a19afc63d6c90f1))
* **cl-workflow:** one away command, questions open by default ([#93](https://github.com/CedarLoom/cedarloom/issues/93)) ([f254cab](https://github.com/CedarLoom/cedarloom/commit/f254cabe152d4358b5812783c65799faf7d7cad0))
* **cl-workflow:** pull request bodies and issues fill the template files ([#222](https://github.com/CedarLoom/cedarloom/issues/222)) ([d0c7462](https://github.com/CedarLoom/cedarloom/commit/d0c74621f8ec692485e531dd9129913542b4a283))
* **cl-workflow:** remove the optional status band ([#52](https://github.com/CedarLoom/cedarloom/issues/52)) ([03debda](https://github.com/CedarLoom/cedarloom/commit/03debda850ae0462bebdde77d6c1ef5faeaa37d7))
* **cl-workflow:** role guard refuses commits that skip the commit hooks ([#184](https://github.com/CedarLoom/cedarloom/issues/184)) ([04b96b0](https://github.com/CedarLoom/cedarloom/commit/04b96b06c84db158bcb41006acbd1e6b94ccd54f))
* **cl-workflow:** set the model map's efforts from the effort sweep ([#231](https://github.com/CedarLoom/cedarloom/issues/231)) ([5130e48](https://github.com/CedarLoom/cedarloom/commit/5130e487b1cf06142137c39990929d7f0a0f8271))
* **cl-workflow:** test phase runs new and changed tests on the base commit ([#96](https://github.com/CedarLoom/cedarloom/issues/96)) ([89a26aa](https://github.com/CedarLoom/cedarloom/commit/89a26aafcabb16cc3d0e7ecbf12f2354f0e51f36))
* **cl-workflow:** verify by running, guarded checks and a draft-first route ([#223](https://github.com/CedarLoom/cedarloom/issues/223)) ([79cc393](https://github.com/CedarLoom/cedarloom/commit/79cc3934caf449ef896236fefd37178bd8753e18))
* **cl-workflow:** zoom-out design check agent and /cl-skills:zoom-out ([#294](https://github.com/CedarLoom/cedarloom/issues/294)) ([f48db86](https://github.com/CedarLoom/cedarloom/commit/f48db86d7d8d8aa0a35b1b62e7726d3f02274276))
* deliver the working rules and use their risk classes everywhere ([#373](https://github.com/CedarLoom/cedarloom/issues/373)) ([9ab7df2](https://github.com/CedarLoom/cedarloom/commit/9ab7df21913dd3ff7fceff2a9bbf90035f69220c))
* initial commit, CedarLoom Claude Code plugins ([3f806a2](https://github.com/CedarLoom/cedarloom/commit/3f806a2e00f17e60ce81488a4a2f55ed73834220))
* one model map and its resolver ([#214](https://github.com/CedarLoom/cedarloom/issues/214)) ([fe12861](https://github.com/CedarLoom/cedarloom/commit/fe128615696d7cb517817be21455e76249a27f0e))
* remove retired skills and legacy paths ([#137](https://github.com/CedarLoom/cedarloom/issues/137)) ([2a0727c](https://github.com/CedarLoom/cedarloom/commit/2a0727c3228fcb3a6a7889c09686f5e68139e6fd))
* require Claude Code 2.1.330 through engines in plugin.json ([#199](https://github.com/CedarLoom/cedarloom/issues/199)) ([82cb662](https://github.com/CedarLoom/cedarloom/commit/82cb662f0e7f1408375fae3002dc2ad213de5c7f))
* **role-guard:** add roles for the project bot and the role bots ([#40](https://github.com/CedarLoom/cedarloom/issues/40)) ([496ed61](https://github.com/CedarLoom/cedarloom/commit/496ed61a1c0d26caccd86197d97e82746afe5c0f))
* **workflow:** the full workflow with its round limits as a script ([#21](https://github.com/CedarLoom/cedarloom/issues/21)) ([6405b92](https://github.com/CedarLoom/cedarloom/commit/6405b92cdc3f19cfd31b4706b028dc803816ab63))
* **workflow:** typed entries dev and research ([#19](https://github.com/CedarLoom/cedarloom/issues/19)) ([c6a3d1e](https://github.com/CedarLoom/cedarloom/commit/c6a3d1ef14390280b0daafbfc0d50fd769b65a2a))
* **workflow:** workflow definitions and their generator ([#20](https://github.com/CedarLoom/cedarloom/issues/20)) ([9da4ffa](https://github.com/CedarLoom/cedarloom/commit/9da4ffa6e765160a037a48fe626f508cb08d8aa5))


### Bug Fixes

* **cl-orchestration:** keep follow-ups and digests of public repositories local ([#55](https://github.com/CedarLoom/cedarloom/issues/55)) ([07e63f9](https://github.com/CedarLoom/cedarloom/commit/07e63f92b4518405b946feb5a0193cdd7c369c96))
* **cl-orchestration:** merge only a head the reviewer bot approved on GitHub ([#369](https://github.com/CedarLoom/cedarloom/issues/369)) ([4501aa0](https://github.com/CedarLoom/cedarloom/commit/4501aa05fc28ba8634464858820a55f121e9a42e))
* **cl-orchestration:** recognise each owner answer exactly once ([#91](https://github.com/CedarLoom/cedarloom/issues/91)) ([08bc326](https://github.com/CedarLoom/cedarloom/commit/08bc326549d5527f94a15d8fa452076dcf775a2f))
* **cl-workflow:** a repository file cannot lower risk rows ([#361](https://github.com/CedarLoom/cedarloom/issues/361)) ([370c3be](https://github.com/CedarLoom/cedarloom/commit/370c3be4709872b4f51e4e3a935d780d704355ca))
* **cl-workflow:** agent links via CLAUDE_PLUGIN_ROOT, recheck without review skills ([#371](https://github.com/CedarLoom/cedarloom/issues/371)) ([f4e666a](https://github.com/CedarLoom/cedarloom/commit/f4e666ad950760ba10fceebffc151b7e0cb69638))
* **cl-workflow:** ask hook ages out window files and drops an unused export, a second reader and copy assertions ([#321](https://github.com/CedarLoom/cedarloom/issues/321)) ([52d68fa](https://github.com/CedarLoom/cedarloom/commit/52d68fa21c3db36bc9ade4807d54971bf4c427de))
* **cl-workflow:** away off in Codex and the questions log read after the append ([#239](https://github.com/CedarLoom/cedarloom/issues/239)) ([0cf87ee](https://github.com/CedarLoom/cedarloom/commit/0cf87eee25f42da9e6df388b5ad519f795264b7f))
* **cl-workflow:** bot roles in every bot setting; unknown roles take the strictest rules ([#88](https://github.com/CedarLoom/cedarloom/issues/88)) ([77a5b33](https://github.com/CedarLoom/cedarloom/commit/77a5b33816d4aec7d10c4bf1fb4eb00ba29da208))
* **cl-workflow:** decode ANSI-C quoting before every guard check ([#97](https://github.com/CedarLoom/cedarloom/issues/97)) ([82d1a87](https://github.com/CedarLoom/cedarloom/commit/82d1a8704c1ff669dac28735738d62edd2eb60fc))
* **cl-workflow:** eval suite fixes before the first baseline ([#150](https://github.com/CedarLoom/cedarloom/issues/150)) ([d7a8d7c](https://github.com/CedarLoom/cedarloom/commit/d7a8d7cab03a115a0294861fe46ed57365ffe05f))
* **cl-workflow:** full workflow script refuses a run without task or plan, with tests that read the prompts ([#314](https://github.com/CedarLoom/cedarloom/issues/314)) ([ef9f3b7](https://github.com/CedarLoom/cedarloom/commit/ef9f3b74ac51503af74e85a5e32d72b399958798))
* **cl-workflow:** generator check fails on a generated file without a definition ([#312](https://github.com/CedarLoom/cedarloom/issues/312)) ([21bb289](https://github.com/CedarLoom/cedarloom/commit/21bb289541c87487bcc57d35816726910711365c))
* **cl-workflow:** refuse answer mode in unattended sessions ([#71](https://github.com/CedarLoom/cedarloom/issues/71)) ([cd8f1fc](https://github.com/CedarLoom/cedarloom/commit/cd8f1fc531350a26dc68c898d57a1e2ac2a79693))
* **cl-workflow:** refuse builder pushes hidden by inner shells, pass grep search text ([#244](https://github.com/CedarLoom/cedarloom/issues/244)) ([1817333](https://github.com/CedarLoom/cedarloom/commit/1817333e815bb9efab69704661f51b3be77568f6))
* **cl-workflow:** role guard refuses a push whose branch it cannot read and bare mode under every launcher name ([#308](https://github.com/CedarLoom/cedarloom/issues/308)) ([772b456](https://github.com/CedarLoom/cedarloom/commit/772b456393d1983c4330992272e72103e0af2b88))
* **cl-workflow:** role guard refuses glob refspecs and tags created in the same command ([#228](https://github.com/CedarLoom/cedarloom/issues/228)) ([5ad9275](https://github.com/CedarLoom/cedarloom/commit/5ad9275f726d02ca48e2d4d06f61313d2823c74e))
* **cl-workflow:** stages only for scripted definitions, no test phase after the loop, no unreached runner branches ([#328](https://github.com/CedarLoom/cedarloom/issues/328)) ([0d2824f](https://github.com/CedarLoom/cedarloom/commit/0d2824f55d56dd1825c1486babf14b5bd12d3ac0))
* **evals:** graders that pass wrong answers or fail right ones in cl-repo and cl-workflow ([#324](https://github.com/CedarLoom/cedarloom/issues/324)) ([4717d89](https://github.com/CedarLoom/cedarloom/commit/4717d89fc3a4b912834a89ca79644729c1489ed3))
* hold unclear issues at Pick, label every answered question, state the band's Ponytail rule ([#10](https://github.com/CedarLoom/cedarloom/issues/10)) ([1813bec](https://github.com/CedarLoom/cedarloom/commit/1813bec074918f79c1f53d7e86e50dc7c24c347e))
* review rounds read one way in the workflow and the coordinator ([#18](https://github.com/CedarLoom/cedarloom/issues/18)) ([5714d2b](https://github.com/CedarLoom/cedarloom/commit/5714d2b6217e6b9464a1437e5ef8fa78b25a568a))
* role bots read no raw comments, and the question queue survives rm -r, mv and a .gitignore re-include ([#366](https://github.com/CedarLoom/cedarloom/issues/366)) ([a530086](https://github.com/CedarLoom/cedarloom/commit/a53008671beaa081f207e5cf6ddcc02963602594))


### Documentation

* the project bot replaces the coordinator run ([#273](https://github.com/CedarLoom/cedarloom/issues/273)) ([b80fe06](https://github.com/CedarLoom/cedarloom/commit/b80fe06ea8387e68ae885b591e4aa6ef521d3148))


### Miscellaneous Chores

* license under MIT ([#218](https://github.com/CedarLoom/cedarloom/issues/218)) ([46501fd](https://github.com/CedarLoom/cedarloom/commit/46501fd63576057b4c28aba8be7b21cb375fd14d))

## [0.2.0](https://github.com/CedarLoom/cedarloom/compare/cedarloom-workflow-v0.1.0...cedarloom-workflow-v0.2.0) (2026-12-01)


### ⚠ BREAKING CHANGES

* deliver the working rules and use their risk classes everywhere ([#373](https://github.com/CedarLoom/cedarloom/issues/373))
* **cl-orchestration:** merge only a head the reviewer bot approved on GitHub ([#369](https://github.com/CedarLoom/cedarloom/issues/369))
* **cl-orchestration:** fold cl-builder into the project bot ([#367](https://github.com/CedarLoom/cedarloom/issues/367))
* **cl-workflow:** stages only for scripted definitions, no test phase after the loop, no unreached runner branches ([#328](https://github.com/CedarLoom/cedarloom/issues/328))
* the project bot replaces the coordinator run ([#273](https://github.com/CedarLoom/cedarloom/issues/273))
* **cl-workflow:** set the model map's efforts from the effort sweep ([#231](https://github.com/CedarLoom/cedarloom/issues/231))
* **cl-workflow:** verify by running, guarded checks and a draft-first route ([#223](https://github.com/CedarLoom/cedarloom/issues/223))
* **cl-workflow:** pull request bodies and issues fill the template files ([#222](https://github.com/CedarLoom/cedarloom/issues/222))
* license under MIT ([#218](https://github.com/CedarLoom/cedarloom/issues/218))
* one model map and its resolver ([#214](https://github.com/CedarLoom/cedarloom/issues/214))
* the coordinator reads its policy from `cedarloom.json` at the repository root (`schemaVersion` 3, with `$schema` set to `https://cedarloom.github.io/cedarloom/schema/cedarloom.json`).
* require Claude Code 2.1.330 through engines in plugin.json ([#199](https://github.com/CedarLoom/cedarloom/issues/199))
* remove retired skills and legacy paths ([#137](https://github.com/CedarLoom/cedarloom/issues/137))
* **cl-workflow:** remove the optional status band ([#52](https://github.com/CedarLoom/cedarloom/issues/52))

### Features

* cedarloom.json replaces the policy file ([#209](https://github.com/CedarLoom/cedarloom/issues/209)) ([0fa35d5](https://github.com/CedarLoom/cedarloom/commit/0fa35d538bc3877c120b53619dbf3527e31b6890))
* **cl-orchestration:** builder, reviewer and maintain role bots ([#116](https://github.com/CedarLoom/cedarloom/issues/116)) ([07eccfd](https://github.com/CedarLoom/cedarloom/commit/07eccfd755f8f33fec95c85418e217c189698faa))
* **cl-orchestration:** cl-cleanup bot ([#365](https://github.com/CedarLoom/cedarloom/issues/365)) ([9ebebfa](https://github.com/CedarLoom/cedarloom/commit/9ebebfaf96b33f8929fe2a843cf8dc52f7276240))
* **cl-orchestration:** fold cl-builder into the project bot ([#367](https://github.com/CedarLoom/cedarloom/issues/367)) ([0c97863](https://github.com/CedarLoom/cedarloom/commit/0c97863d4fa696342df797390086ac87a57b0631))
* **cl-orchestration:** one bot per development stage in setup ([#80](https://github.com/CedarLoom/cedarloom/issues/80)) ([be7311b](https://github.com/CedarLoom/cedarloom/commit/be7311b4bd060edb68a722c430cbe68678fddb98))
* **cl-orchestration:** planner bot with owner-approved goal cards pinned by hash ([#333](https://github.com/CedarLoom/cedarloom/issues/333)) ([ea659b9](https://github.com/CedarLoom/cedarloom/commit/ea659b95639922f325327fbd67f94f7c290ba233))
* **cl-skills:** diagnose finds the cause of a bug before any fix ([#291](https://github.com/CedarLoom/cedarloom/issues/291)) ([de96031](https://github.com/CedarLoom/cedarloom/commit/de9603134700583bf9cb92e194d48d6582987239))
* **cl-skills:** grill runs the Settle interview on demand ([#292](https://github.com/CedarLoom/cedarloom/issues/292)) ([0f7d756](https://github.com/CedarLoom/cedarloom/commit/0f7d756e00f55664093f90d27aa24a169a4c6a5a))
* **cl-workflow:** /cl-workflow:lite for one-sentence changes ([#113](https://github.com/CedarLoom/cedarloom/issues/113)) ([17f549c](https://github.com/CedarLoom/cedarloom/commit/17f549c7e2270e7952098e2529b9dfd5d8df242c))
* **cl-workflow:** a question count for /cl-workflow:questions ([#65](https://github.com/CedarLoom/cedarloom/issues/65)) ([e536cc0](https://github.com/CedarLoom/cedarloom/commit/e536cc050614aeec13da9c68b5316e53f70739f4))
* **cl-workflow:** ask reads a bare number as minutes ([#90](https://github.com/CedarLoom/cedarloom/issues/90)) ([57d1538](https://github.com/CedarLoom/cedarloom/commit/57d1538afe1076ee237ad033432025ade3d0255d))
* **cl-workflow:** guides for tests and domain terms ([#281](https://github.com/CedarLoom/cedarloom/issues/281)) ([ca1b508](https://github.com/CedarLoom/cedarloom/commit/ca1b50858661a5ea4356ec5922584cb75fc11eed))
* **cl-workflow:** hide the workflow skill from the slash menu ([#99](https://github.com/CedarLoom/cedarloom/issues/99)) ([071dca2](https://github.com/CedarLoom/cedarloom/commit/071dca2fb23bcad62da2938d7deab1b560238b8b))
* **cl-workflow:** maintainability rule for agents and reviews ([#79](https://github.com/CedarLoom/cedarloom/issues/79)) ([eb01f35](https://github.com/CedarLoom/cedarloom/commit/eb01f359aba0fabae558ed053a19afc63d6c90f1))
* **cl-workflow:** one away command, questions open by default ([#93](https://github.com/CedarLoom/cedarloom/issues/93)) ([f254cab](https://github.com/CedarLoom/cedarloom/commit/f254cabe152d4358b5812783c65799faf7d7cad0))
* **cl-workflow:** pull request bodies and issues fill the template files ([#222](https://github.com/CedarLoom/cedarloom/issues/222)) ([d0c7462](https://github.com/CedarLoom/cedarloom/commit/d0c74621f8ec692485e531dd9129913542b4a283))
* **cl-workflow:** remove the optional status band ([#52](https://github.com/CedarLoom/cedarloom/issues/52)) ([03debda](https://github.com/CedarLoom/cedarloom/commit/03debda850ae0462bebdde77d6c1ef5faeaa37d7))
* **cl-workflow:** role guard refuses commits that skip the commit hooks ([#184](https://github.com/CedarLoom/cedarloom/issues/184)) ([04b96b0](https://github.com/CedarLoom/cedarloom/commit/04b96b06c84db158bcb41006acbd1e6b94ccd54f))
* **cl-workflow:** set the model map's efforts from the effort sweep ([#231](https://github.com/CedarLoom/cedarloom/issues/231)) ([5130e48](https://github.com/CedarLoom/cedarloom/commit/5130e487b1cf06142137c39990929d7f0a0f8271))
* **cl-workflow:** test phase runs new and changed tests on the base commit ([#96](https://github.com/CedarLoom/cedarloom/issues/96)) ([89a26aa](https://github.com/CedarLoom/cedarloom/commit/89a26aafcabb16cc3d0e7ecbf12f2354f0e51f36))
* **cl-workflow:** verify by running, guarded checks and a draft-first route ([#223](https://github.com/CedarLoom/cedarloom/issues/223)) ([79cc393](https://github.com/CedarLoom/cedarloom/commit/79cc3934caf449ef896236fefd37178bd8753e18))
* **cl-workflow:** zoom-out design check agent and /cl-skills:zoom-out ([#294](https://github.com/CedarLoom/cedarloom/issues/294)) ([f48db86](https://github.com/CedarLoom/cedarloom/commit/f48db86d7d8d8aa0a35b1b62e7726d3f02274276))
* deliver the working rules and use their risk classes everywhere ([#373](https://github.com/CedarLoom/cedarloom/issues/373)) ([9ab7df2](https://github.com/CedarLoom/cedarloom/commit/9ab7df21913dd3ff7fceff2a9bbf90035f69220c))
* one model map and its resolver ([#214](https://github.com/CedarLoom/cedarloom/issues/214)) ([fe12861](https://github.com/CedarLoom/cedarloom/commit/fe128615696d7cb517817be21455e76249a27f0e))
* remove retired skills and legacy paths ([#137](https://github.com/CedarLoom/cedarloom/issues/137)) ([2a0727c](https://github.com/CedarLoom/cedarloom/commit/2a0727c3228fcb3a6a7889c09686f5e68139e6fd))
* require Claude Code 2.1.330 through engines in plugin.json ([#199](https://github.com/CedarLoom/cedarloom/issues/199)) ([82cb662](https://github.com/CedarLoom/cedarloom/commit/82cb662f0e7f1408375fae3002dc2ad213de5c7f))
* **role-guard:** add roles for the project bot and the role bots ([#40](https://github.com/CedarLoom/cedarloom/issues/40)) ([496ed61](https://github.com/CedarLoom/cedarloom/commit/496ed61a1c0d26caccd86197d97e82746afe5c0f))
* **workflow:** the full workflow with its round limits as a script ([#21](https://github.com/CedarLoom/cedarloom/issues/21)) ([6405b92](https://github.com/CedarLoom/cedarloom/commit/6405b92cdc3f19cfd31b4706b028dc803816ab63))
* **workflow:** typed entries dev and research ([#19](https://github.com/CedarLoom/cedarloom/issues/19)) ([c6a3d1e](https://github.com/CedarLoom/cedarloom/commit/c6a3d1ef14390280b0daafbfc0d50fd769b65a2a))
* **workflow:** workflow definitions and their generator ([#20](https://github.com/CedarLoom/cedarloom/issues/20)) ([9da4ffa](https://github.com/CedarLoom/cedarloom/commit/9da4ffa6e765160a037a48fe626f508cb08d8aa5))


### Bug Fixes

* **cl-orchestration:** keep follow-ups and digests of public repositories local ([#55](https://github.com/CedarLoom/cedarloom/issues/55)) ([07e63f9](https://github.com/CedarLoom/cedarloom/commit/07e63f92b4518405b946feb5a0193cdd7c369c96))
* **cl-orchestration:** merge only a head the reviewer bot approved on GitHub ([#369](https://github.com/CedarLoom/cedarloom/issues/369)) ([4501aa0](https://github.com/CedarLoom/cedarloom/commit/4501aa05fc28ba8634464858820a55f121e9a42e))
* **cl-orchestration:** recognise each owner answer exactly once ([#91](https://github.com/CedarLoom/cedarloom/issues/91)) ([08bc326](https://github.com/CedarLoom/cedarloom/commit/08bc326549d5527f94a15d8fa452076dcf775a2f))
* **cl-workflow:** a repository file cannot lower risk rows ([#361](https://github.com/CedarLoom/cedarloom/issues/361)) ([370c3be](https://github.com/CedarLoom/cedarloom/commit/370c3be4709872b4f51e4e3a935d780d704355ca))
* **cl-workflow:** agent links via CLAUDE_PLUGIN_ROOT, recheck without review skills ([#371](https://github.com/CedarLoom/cedarloom/issues/371)) ([f4e666a](https://github.com/CedarLoom/cedarloom/commit/f4e666ad950760ba10fceebffc151b7e0cb69638))
* **cl-workflow:** ask hook ages out window files and drops an unused export, a second reader and copy assertions ([#321](https://github.com/CedarLoom/cedarloom/issues/321)) ([52d68fa](https://github.com/CedarLoom/cedarloom/commit/52d68fa21c3db36bc9ade4807d54971bf4c427de))
* **cl-workflow:** away off in Codex and the questions log read after the append ([#239](https://github.com/CedarLoom/cedarloom/issues/239)) ([0cf87ee](https://github.com/CedarLoom/cedarloom/commit/0cf87eee25f42da9e6df388b5ad519f795264b7f))
* **cl-workflow:** bot roles in every bot setting; unknown roles take the strictest rules ([#88](https://github.com/CedarLoom/cedarloom/issues/88)) ([77a5b33](https://github.com/CedarLoom/cedarloom/commit/77a5b33816d4aec7d10c4bf1fb4eb00ba29da208))
* **cl-workflow:** decode ANSI-C quoting before every guard check ([#97](https://github.com/CedarLoom/cedarloom/issues/97)) ([82d1a87](https://github.com/CedarLoom/cedarloom/commit/82d1a8704c1ff669dac28735738d62edd2eb60fc))
* **cl-workflow:** eval suite fixes before the first baseline ([#150](https://github.com/CedarLoom/cedarloom/issues/150)) ([d7a8d7c](https://github.com/CedarLoom/cedarloom/commit/d7a8d7cab03a115a0294861fe46ed57365ffe05f))
* **cl-workflow:** full workflow script refuses a run without task or plan, with tests that read the prompts ([#314](https://github.com/CedarLoom/cedarloom/issues/314)) ([ef9f3b7](https://github.com/CedarLoom/cedarloom/commit/ef9f3b74ac51503af74e85a5e32d72b399958798))
* **cl-workflow:** generator check fails on a generated file without a definition ([#312](https://github.com/CedarLoom/cedarloom/issues/312)) ([21bb289](https://github.com/CedarLoom/cedarloom/commit/21bb289541c87487bcc57d35816726910711365c))
* **cl-workflow:** refuse answer mode in unattended sessions ([#71](https://github.com/CedarLoom/cedarloom/issues/71)) ([cd8f1fc](https://github.com/CedarLoom/cedarloom/commit/cd8f1fc531350a26dc68c898d57a1e2ac2a79693))
* **cl-workflow:** refuse builder pushes hidden by inner shells, pass grep search text ([#244](https://github.com/CedarLoom/cedarloom/issues/244)) ([1817333](https://github.com/CedarLoom/cedarloom/commit/1817333e815bb9efab69704661f51b3be77568f6))
* **cl-workflow:** role guard refuses a push whose branch it cannot read and bare mode under every launcher name ([#308](https://github.com/CedarLoom/cedarloom/issues/308)) ([772b456](https://github.com/CedarLoom/cedarloom/commit/772b456393d1983c4330992272e72103e0af2b88))
* **cl-workflow:** role guard refuses glob refspecs and tags created in the same command ([#228](https://github.com/CedarLoom/cedarloom/issues/228)) ([5ad9275](https://github.com/CedarLoom/cedarloom/commit/5ad9275f726d02ca48e2d4d06f61313d2823c74e))
* **cl-workflow:** stages only for scripted definitions, no test phase after the loop, no unreached runner branches ([#328](https://github.com/CedarLoom/cedarloom/issues/328)) ([0d2824f](https://github.com/CedarLoom/cedarloom/commit/0d2824f55d56dd1825c1486babf14b5bd12d3ac0))
* **evals:** graders that pass wrong answers or fail right ones in cl-repo and cl-workflow ([#324](https://github.com/CedarLoom/cedarloom/issues/324)) ([4717d89](https://github.com/CedarLoom/cedarloom/commit/4717d89fc3a4b912834a89ca79644729c1489ed3))
* hold unclear issues at Pick, label every answered question, state the band's Ponytail rule ([#10](https://github.com/CedarLoom/cedarloom/issues/10)) ([1813bec](https://github.com/CedarLoom/cedarloom/commit/1813bec074918f79c1f53d7e86e50dc7c24c347e))
* review rounds read one way in the workflow and the coordinator ([#18](https://github.com/CedarLoom/cedarloom/issues/18)) ([5714d2b](https://github.com/CedarLoom/cedarloom/commit/5714d2b6217e6b9464a1437e5ef8fa78b25a568a))
* role bots read no raw comments, and the question queue survives rm -r, mv and a .gitignore re-include ([#366](https://github.com/CedarLoom/cedarloom/issues/366)) ([a530086](https://github.com/CedarLoom/cedarloom/commit/a53008671beaa081f207e5cf6ddcc02963602594))


### Documentation

* the project bot replaces the coordinator run ([#273](https://github.com/CedarLoom/cedarloom/issues/273)) ([b80fe06](https://github.com/CedarLoom/cedarloom/commit/b80fe06ea8387e68ae885b591e4aa6ef521d3148))


### Miscellaneous Chores

* license under MIT ([#218](https://github.com/CedarLoom/cedarloom/issues/218)) ([46501fd](https://github.com/CedarLoom/cedarloom/commit/46501fd63576057b4c28aba8be7b21cb375fd14d))

## 0.1.0 (2026-11-18)


### Features

* initial commit, CedarLoom Claude Code plugins ([3f806a2](https://github.com/CedarLoom/cedarloom/commit/3f806a2e00f17e60ce81488a4a2f55ed73834220))
