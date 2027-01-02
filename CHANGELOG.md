# Changelog

## [0.79.0](https://github.com/CedarLoom/cedarloom/compare/v0.78.0...v0.79.0) (2027-01-02)


### Features

* a ticket of a risk class you choose waits for your yes to its text before its build ([#4085](https://github.com/CedarLoom/cedarloom/issues/4085)) ([23ef30a](https://github.com/CedarLoom/cedarloom/commit/23ef30a07492db78f8fa32e6a6015505589e6267))
* a ticket that waits for your yes says how it will be built ([#4086](https://github.com/CedarLoom/cedarloom/issues/4086)) ([823edc8](https://github.com/CedarLoom/cedarloom/commit/823edc8be597a01d2a7c3e9e3e5bc1476e7b6c13))
* the command line lists the plans that wait for your yes and takes your answer ([#4087](https://github.com/CedarLoom/cedarloom/issues/4087)) ([67c5048](https://github.com/CedarLoom/cedarloom/commit/67c5048422e508fd2fa933d4de8272eb18852f08))
* you read a plan and answer it in the Inbox, on a phone too ([#4088](https://github.com/CedarLoom/cedarloom/issues/4088)) ([1183c6d](https://github.com/CedarLoom/cedarloom/commit/1183c6df618eb9f8e913c181bf77e4276d8e0b4b))
* you see and set from which risk you approve plans, in the app and in status ([#4089](https://github.com/CedarLoom/cedarloom/issues/4089)) ([86731a8](https://github.com/CedarLoom/cedarloom/commit/86731a87569f2a5cc4cec3f6f7daa126cce64540))

## [0.78.0](https://github.com/CedarLoom/cedarloom/compare/v0.77.0...v0.78.0) (2027-01-01)


### Features

* **app:** every page read the config twice for the full autonomy chip, now once, and the chip follows a change at once ([#4052](https://github.com/CedarLoom/cedarloom/issues/4052)) ([815a5fb](https://github.com/CedarLoom/cedarloom/commit/815a5fb345ba1f82bf82b34b81e1a8c9bcc3182a))
* **cli:** overview and todo started processes for reads they had already made, now each runs once ([#4059](https://github.com/CedarLoom/cedarloom/issues/4059)) ([cd85e40](https://github.com/CedarLoom/cedarloom/commit/cd85e40a84f84093db39b78a51ee0a1ed9ee026a))
* long instruction files stayed under the line limits, now the lint counts tokens ([#4050](https://github.com/CedarLoom/cedarloom/issues/4050)) ([79de9ce](https://github.com/CedarLoom/cedarloom/commit/79de9cebc83f6e20d149fa3f46dd5fba474668f5))
* the file size check counts characters, so text no longer hides in long lines ([#4058](https://github.com/CedarLoom/cedarloom/issues/4058)) ([29214a0](https://github.com/CedarLoom/cedarloom/commit/29214a0a5fae0a4b8074e9434517e249c66fca34))


### Bug fixes

* **app:** a feature switch's Undo left no line behind, now switches use the settings' change and outcome ([#4067](https://github.com/CedarLoom/cedarloom/issues/4067)) ([ef13057](https://github.com/CedarLoom/cedarloom/commit/ef13057d5314b45a7359089e04da0331136c0727))
* **app:** pages asked every minute for what the server's events renew, now they wait for the events ([#4055](https://github.com/CedarLoom/cedarloom/issues/4055)) ([686025f](https://github.com/CedarLoom/cedarloom/commit/686025fcecbba6b9c193b57e8e81d8c5c57a111f))
* **app:** some controls showed without their styles, now one import loads all Mantine styles ([#4056](https://github.com/CedarLoom/cedarloom/issues/4056)) ([b23602b](https://github.com/CedarLoom/cedarloom/commit/b23602b4a1d8be0a221f2993d0ef7cf82832f90f))
* **build:** host plugin bundles shipped 177 KB that nothing reads, now those files are left out ([#4051](https://github.com/CedarLoom/cedarloom/issues/4051)) ([b820b81](https://github.com/CedarLoom/cedarloom/commit/b820b815648e83e4c4e41fba6f0d53f7e3fa2caf))
* **cli:** report and measures showed no cost for Claude Opus 5.6 and Sonnet 5.6 ([#4076](https://github.com/CedarLoom/cedarloom/issues/4076)) ([defc100](https://github.com/CedarLoom/cedarloom/commit/defc1007b9c41142a3b1a2da8ea2b2a7f60947b1))
* config compare and the inventory missed Copilot CLI settings that turn its hooks off ([#4075](https://github.com/CedarLoom/cedarloom/issues/4075)) ([6586f47](https://github.com/CedarLoom/cedarloom/commit/6586f472a0f09626fba1c6d37f0551adff76253c))
* **watcher:** an idle watcher asked Podman for containers and kept old records, now it does neither ([#4063](https://github.com/CedarLoom/cedarloom/issues/4063)) ([7fc258d](https://github.com/CedarLoom/cedarloom/commit/7fc258d8848627dc7b204b2f2457960af4b15559))
* **watcher:** follow-up briefs held the whole workflow skill, now only those of critical pull requests do ([#4071](https://github.com/CedarLoom/cedarloom/issues/4071)) ([5fd852e](https://github.com/CedarLoom/cedarloom/commit/5fd852e3d54d90a8bc4a705360971ae0548dd77c))
* **watcher:** repair briefs quoted job cleanup lines and gate jobs, now they quote the failure only ([#4061](https://github.com/CedarLoom/cedarloom/issues/4061)) ([be571b5](https://github.com/CedarLoom/cedarloom/commit/be571b5b96ff1382f332dbe3b2e124ece0dbd5ca))
* **watcher:** repair jobs counted as runs of the Implement with review flow, now they count for no flow ([#4062](https://github.com/CedarLoom/cedarloom/issues/4062)) ([011a8f7](https://github.com/CedarLoom/cedarloom/commit/011a8f7560a3b7ac56e60e4deb8a9ec28af62600))
* workers were asked for an issue or a Risk: line their briefs rule out, now both follow the brief ([#4054](https://github.com/CedarLoom/cedarloom/issues/4054)) ([5e9a71c](https://github.com/CedarLoom/cedarloom/commit/5e9a71c29e90d39995351960a3f4b80c035967f4))


### Performance

* **watcher:** each poll read every ended run's journal again and again, now one is read only when it changed ([#4060](https://github.com/CedarLoom/cedarloom/issues/4060)) ([8162536](https://github.com/CedarLoom/cedarloom/commit/8162536447f3b8c9502ba48c0e3be179606728bd))


### Documentation

* **app:** the pictures show the views as they are on main ([#4070](https://github.com/CedarLoom/cedarloom/issues/4070)) ([3bd4b4e](https://github.com/CedarLoom/cedarloom/commit/3bd4b4e9f3f59383e3345cf09c37f0241a8ad3c6))
* help and pages name the current work modes and config layers ([#4057](https://github.com/CedarLoom/cedarloom/issues/4057)) ([effbc7f](https://github.com/CedarLoom/cedarloom/commit/effbc7fdb472be63320b113c6fd9f421a1801491))

## [0.77.0](https://github.com/CedarLoom/cedarloom/compare/v0.76.0...v0.77.0) (2027-01-01)


### ⚠ BREAKING CHANGES

* measurements that never led to a change are gone, and the others see edits made in the shell ([#4026](https://github.com/CedarLoom/cedarloom/issues/4026))
* a repair that did not work stayed done, now the cause comes back when seen again ([#4020](https://github.com/CedarLoom/cedarloom/issues/4020))

### Features

* a repair that did not work stayed done, now the cause comes back when seen again ([#4020](https://github.com/CedarLoom/cedarloom/issues/4020)) ([568ac11](https://github.com/CedarLoom/cedarloom/commit/568ac11643d0fbf2f8778be7d2504a0633ea7d68))
* **app:** a config that a new version refuses left the app stuck, now it shows the rewrite and asks ([#4000](https://github.com/CedarLoom/cedarloom/issues/4000)) ([81815be](https://github.com/CedarLoom/cedarloom/commit/81815bea2537df9d0d8121cce699e93d6a47a60a))
* measurements that never led to a change are gone, and the others see edits made in the shell ([#4026](https://github.com/CedarLoom/cedarloom/issues/4026)) ([641f137](https://github.com/CedarLoom/cedarloom/commit/641f137e86915c56eb3f6682f67d6fbb60762ae9))
* **providers:** a Claude Code worker started with claude.ai connectors it did not use, now they are off ([#4027](https://github.com/CedarLoom/cedarloom/issues/4027)) ([a991b29](https://github.com/CedarLoom/cedarloom/commit/a991b29353a55d781386fe8a8bb2768abd7d3239))
* **watcher:** a repair worker followed review steps that were switched off, now its brief holds only its parts ([#4024](https://github.com/CedarLoom/cedarloom/issues/4024)) ([5e31bdf](https://github.com/CedarLoom/cedarloom/commit/5e31bdff0d574da3af5b33d1796444e165d46da2))


### Bug fixes

* **app:** two browser tests failed on every Mac run, now a short issue link is wide enough and the focus test waits for the page ([#4023](https://github.com/CedarLoom/cedarloom/issues/4023)) ([1850c38](https://github.com/CedarLoom/cedarloom/commit/1850c383ac8b24f6a37cfb80e38d6aa1544b8306))
* **setup:** a release merged in a merge queue batch is not released by the described job ([#4005](https://github.com/CedarLoom/cedarloom/issues/4005)) ([e195956](https://github.com/CedarLoom/cedarloom/commit/e195956f29a99afd7cc5386244ee3c9b469c5bb4))
* **watcher:** a conflict repair waited hours for another one and met the same base, now repairs run side by side ([#4025](https://github.com/CedarLoom/cedarloom/issues/4025)) ([0dcba19](https://github.com/CedarLoom/cedarloom/commit/0dcba19bdb1d1c49079977aa54291589844ac430))
* **watcher:** a repository without labels was never read, now it is, and health warns about an unread one ([#4022](https://github.com/CedarLoom/cedarloom/issues/4022)) ([0d23ce5](https://github.com/CedarLoom/cedarloom/commit/0d23ce5ab6a44d25dd528170c23f0724ce8b1c05))
* **workflow:** the check of a pull request text refused the file a builder writes, now it reads its fields ([#4021](https://github.com/CedarLoom/cedarloom/issues/4021)) ([6113360](https://github.com/CedarLoom/cedarloom/commit/61133603bd2d73955f7da8b7a772b82aa66789a5))


### Documentation

* **app:** the pictures show the views as they are on main ([#3990](https://github.com/CedarLoom/cedarloom/issues/3990)) ([d5ffb8c](https://github.com/CedarLoom/cedarloom/commit/d5ffb8cf186a78373fc16695e416b6fd6c20f498))
* **monitor:** switching off connectors and bundled skills made a worker's start larger, now the numbers are written down ([#4017](https://github.com/CedarLoom/cedarloom/issues/4017)) ([b0025fe](https://github.com/CedarLoom/cedarloom/commit/b0025fef5da5fe2725adb5a3b1e577f629946d33))

## [0.76.0](https://github.com/CedarLoom/cedarloom/compare/v0.75.0...v0.76.0) (2026-12-31)


### Features

* **app:** add, move and remove projects in the app, each shown before it is written ([#3974](https://github.com/CedarLoom/cedarloom/issues/3974)) ([d15f70a](https://github.com/CedarLoom/cedarloom/commit/d15f70a5692ded269875c2485b5cad7aca894ca6))
* **app:** connect Telegram, Discord and Slack from Settings ([#3998](https://github.com/CedarLoom/cedarloom/issues/3998)) ([6fee39d](https://github.com/CedarLoom/cedarloom/commit/6fee39d1fe28c9634ed266cde8cb29ef3c574392))
* **app:** Home installs the plugin and names a missing agent ([#3987](https://github.com/CedarLoom/cedarloom/issues/3987)) ([fbb80ca](https://github.com/CedarLoom/cedarloom/commit/fbb80ca5b8a7ecdf4302129e5aeaa2d2e0df5cca))
* **app:** Home names the install of the cedarloom command where it is missing ([#3966](https://github.com/CedarLoom/cedarloom/issues/3966)) ([5bb4621](https://github.com/CedarLoom/cedarloom/commit/5bb46211609ad528debcef0cf83b2b86296fdcb3))
* **app:** keep the first steps on Home until the first task ran ([#3973](https://github.com/CedarLoom/cedarloom/issues/3973)) ([c768401](https://github.com/CedarLoom/cedarloom/commit/c768401320db39c26e803acb8f72e9d2f7d17a3b))
* **app:** restart, stop and clean up from Health ([#3984](https://github.com/CedarLoom/cedarloom/issues/3984)) ([58d3469](https://github.com/CedarLoom/cedarloom/commit/58d3469655033d201c0ac2e136aceb8b54874260))
* **app:** run triage from the Triage view ([#3983](https://github.com/CedarLoom/cedarloom/issues/3983)) ([18a450a](https://github.com/CedarLoom/cedarloom/commit/18a450a76ab3596d5679c5f4f65f0828c0fe5adc))
* **app:** take over a task by hand and give it back from its page ([#3985](https://github.com/CedarLoom/cedarloom/issues/3985)) ([7db5c7d](https://github.com/CedarLoom/cedarloom/commit/7db5c7dfb3389d5c95739da60905e4c97a59d0cc))
* **app:** test notices and incoming webhooks from Settings ([#3991](https://github.com/CedarLoom/cedarloom/issues/3991)) ([5e67b40](https://github.com/CedarLoom/cedarloom/commit/5e67b4009b63b537c2f6eebb8b7c7a2c7dde05c8))
* **app:** the work mode looked different in each place, now one slider everywhere ([#3992](https://github.com/CedarLoom/cedarloom/issues/3992)) ([f469edf](https://github.com/CedarLoom/cedarloom/commit/f469edf6c2f02be323af485fbcce2b909cf2cc36))
* **cli:** setup --machine makes a computer ready before the first project ([#3975](https://github.com/CedarLoom/cedarloom/issues/3975)) ([22d89d3](https://github.com/CedarLoom/cedarloom/commit/22d89d35258d96058bf3146ac5693a9164caef9a))
* **cli:** the command shows what adding a project will change ([#3972](https://github.com/CedarLoom/cedarloom/issues/3972)) ([1b19747](https://github.com/CedarLoom/cedarloom/commit/1b19747469f72860258fdfb66b8d5681cd7b64ed))


### Bug fixes

* **app:** show a project of Projects in two lines on a laptop screen ([#3997](https://github.com/CedarLoom/cedarloom/issues/3997)) ([2f82a1f](https://github.com/CedarLoom/cedarloom/commit/2f82a1faf6b40403fe6cfce494c5f3898f70176c))
* **watcher:** keep a finished build whose pull request text is refused ([#3986](https://github.com/CedarLoom/cedarloom/issues/3986)) ([fadd6a5](https://github.com/CedarLoom/cedarloom/commit/fadd6a518cb1f8a35964512b5c471e2a476a9a33))


### Documentation

* **app:** the pictures show the views as they are on main ([#3988](https://github.com/CedarLoom/cedarloom/issues/3988)) ([2d9c9e1](https://github.com/CedarLoom/cedarloom/commit/2d9c9e1cacbd7eadc9b755c33e38d403a9f90ec8))

## [0.75.0](https://github.com/CedarLoom/cedarloom/compare/v0.74.0...v0.75.0) (2026-12-31)


### Features

* **antigravity:** the guard judges the task and the workflow tool ([#3942](https://github.com/CedarLoom/cedarloom/issues/3942)) ([77ec064](https://github.com/CedarLoom/cedarloom/commit/77ec064d662608c4d1c409c46eb9d9f5af00bf25))
* **app:** first steps start with cedarloom setup, so a new user gets labels, models and the plugin ([#3949](https://github.com/CedarLoom/cedarloom/issues/3949)) ([361dae4](https://github.com/CedarLoom/cedarloom/commit/361dae42361b74f944d2784b106efbdc4bdcdb23))
* **guard:** a worker writes no plugin that Claude Code loads without an install ([#3948](https://github.com/CedarLoom/cedarloom/issues/3948)) ([c03579f](https://github.com/CedarLoom/cedarloom/commit/c03579ff53fea7a7b89b1c79692c4bc0cc6cc03f))
* **guard:** the guard reads where a git push goes ([#3945](https://github.com/CedarLoom/cedarloom/issues/3945)) ([6a3cdd2](https://github.com/CedarLoom/cedarloom/commit/6a3cdd2f6ce18c74744a767aa03fc5c8ac0a0b9a))
* **watcher:** a follow-up worker checks a review bot's text against the code ([#3943](https://github.com/CedarLoom/cedarloom/issues/3943)) ([d73e125](https://github.com/CedarLoom/cedarloom/commit/d73e12585aea11ab37462afa33622b94170bf852))
* **watcher:** a worker that repairs a red browser test runs it once before its push ([#3961](https://github.com/CedarLoom/cedarloom/issues/3961)) ([0b45afd](https://github.com/CedarLoom/cedarloom/commit/0b45afd083c82aa112a23dee4340409cfb746dd4))
* **watcher:** a worker waits for the owner where its branch changed hook files ([#3957](https://github.com/CedarLoom/cedarloom/issues/3957)) ([f941d66](https://github.com/CedarLoom/cedarloom/commit/f941d662ddd4c5360b46539494bb0ec920ac09f8))
* **watcher:** the code scanning alerts of one tool share one ticket ([#3929](https://github.com/CedarLoom/cedarloom/issues/3929)) ([4754632](https://github.com/CedarLoom/cedarloom/commit/47546327db7a57b095165f8284f76dc622cd0309))


### Bug fixes

* **cli:** an unsupported Node.js version is named instead of ending in silence ([#3950](https://github.com/CedarLoom/cedarloom/issues/3950)) ([96deef5](https://github.com/CedarLoom/cedarloom/commit/96deef568ad0b9403e994feefe3df47feb3b4cc3))
* **deps:** js-yaml 4.3.3 ([#3944](https://github.com/CedarLoom/cedarloom/issues/3944)) ([b6ffc92](https://github.com/CedarLoom/cedarloom/commit/b6ffc92ba86a19c0a82d883c681db50201dcf6c4))
* **gitlab:** the watcher sees a new commit or a passed check at once, and GitLab Free is supported ([#3925](https://github.com/CedarLoom/cedarloom/issues/3925)) ([cbbf21c](https://github.com/CedarLoom/cedarloom/commit/cbbf21cc3b86e6b58324ccf073f649eee0fb866a))
* **watch:** a missing or archived repository no longer gets in the way ([#3930](https://github.com/CedarLoom/cedarloom/issues/3930)) ([3592809](https://github.com/CedarLoom/cedarloom/commit/3592809942f541e9c5d7c8c71ba14baefb1e58e4))
* **watcher:** a flow run ends when its ticket is closed while a question waits ([#3960](https://github.com/CedarLoom/cedarloom/issues/3960)) ([982be0b](https://github.com/CedarLoom/cedarloom/commit/982be0b46a0a67814b6277f21f5493b17b1ba9fa))
* **watcher:** a merge counts as fixed after only where it was the main cause of the fix ([#3951](https://github.com/CedarLoom/cedarloom/issues/3951)) ([5eacf36](https://github.com/CedarLoom/cedarloom/commit/5eacf3633af4156ca2381d17cfd70215b2e2b15d))
* **watcher:** the watcher works at once after a restart ([#3947](https://github.com/CedarLoom/cedarloom/issues/3947)) ([2dbf13d](https://github.com/CedarLoom/cedarloom/commit/2dbf13daa4f647143df9379caa38ba7e25b04c9f))

## [0.74.0](https://github.com/CedarLoom/cedarloom/compare/v0.73.0...v0.74.0) (2026-12-30)


### ⚠ BREAKING CHANGES

* **gitlab:** projects in subgroups work wherever a repository is named ([#3923](https://github.com/CedarLoom/cedarloom/issues/3923))
* **app:** show each project once with its work mode, and switch a whole organization ([#3901](https://github.com/CedarLoom/cedarloom/issues/3901))
* GitLab needs one token and no extra program ([#3905](https://github.com/CedarLoom/cedarloom/issues/3905))
* **hosts:** a Copilot CLI worker keeps its own sign-in, and a test runs the real CLI ([#3906](https://github.com/CedarLoom/cedarloom/issues/3906))
* three work modes, off, maintain and active, and a project that is off stays in every list ([#3880](https://github.com/CedarLoom/cedarloom/issues/3880))

### Features

* an extension can bring color themes for the app ([#3922](https://github.com/CedarLoom/cedarloom/issues/3922)) ([208e822](https://github.com/CedarLoom/cedarloom/commit/208e8222960fdee498a00fbf213935b8a100894d))
* **app:** a bench run's page starts with the answer and what to try next ([#3910](https://github.com/CedarLoom/cedarloom/issues/3910)) ([512f29a](https://github.com/CedarLoom/cedarloom/commit/512f29a037f2b8c26c255d3708ea2f783823a415))
* **app:** each setting has a name of its own, and a topic shows its main choice first ([#3876](https://github.com/CedarLoom/cedarloom/issues/3876)) ([fed7b40](https://github.com/CedarLoom/cedarloom/commit/fed7b40721d665bf5b0d1c4ba1fae092356e1a89))
* **app:** Health and Logs start with what counts and an empty list says why ([#3897](https://github.com/CedarLoom/cedarloom/issues/3897)) ([4f514ab](https://github.com/CedarLoom/cedarloom/commit/4f514ab78b54c69449a1cb7e6eb54a5522132c44))
* **app:** pick a color theme, with a softer Dark, Midnight, Paper and High contrast ([#3921](https://github.com/CedarLoom/cedarloom/issues/3921)) ([935cf4d](https://github.com/CedarLoom/cedarloom/commit/935cf4d4e9e049f0df6296fc57418bb02b5deebc))
* **app:** share a project's setting with the team, so no change goes to the wrong config ([#3879](https://github.com/CedarLoom/cedarloom/issues/3879)) ([3a2a2bf](https://github.com/CedarLoom/cedarloom/commit/3a2a2bfe85ab1e171ef3ac0f46af4bb0621c4b0f))
* **app:** show each project once with its work mode, and switch a whole organization ([#3901](https://github.com/CedarLoom/cedarloom/issues/3901)) ([8284cfd](https://github.com/CedarLoom/cedarloom/commit/8284cfd22cea29788fdd646bbdadc2cf9d4d1a0b))
* **app:** tables read well on a laptop and a page stops at 100rem on a wide screen ([#3886](https://github.com/CedarLoom/cedarloom/issues/3886)) ([285586e](https://github.com/CedarLoom/cedarloom/commit/285586ebd0931c1e9e8cca6df8fae85f0ad6cefb))
* **bench:** one try each first, then only the best again, and more tries for an ended run ([#3900](https://github.com/CedarLoom/cedarloom/issues/3900)) ([2781549](https://github.com/CedarLoom/cedarloom/commit/2781549aa18aa0e8bd654bec8249b68f6a219812))
* **bench:** prices before a run, the state of each setup during it and marks after it ([#3894](https://github.com/CedarLoom/cedarloom/issues/3894)) ([9120e44](https://github.com/CedarLoom/cedarloom/commit/9120e44b99468ccec577a9e464a3e1ad5c9b466b))
* **bench:** start a run on one page from a finished task ([#3902](https://github.com/CedarLoom/cedarloom/issues/3902)) ([ac56703](https://github.com/CedarLoom/cedarloom/commit/ac5670398b4ef52620dd71cf1e9f461c27f4cb5d))
* every file you write for CedarLoom has a published schema, and one page lists them ([#3904](https://github.com/CedarLoom/cedarloom/issues/3904)) ([d3d7795](https://github.com/CedarLoom/cedarloom/commit/d3d7795ec77d92a4e38ecc1b45742fdc87e829e6))
* GitLab needs one token and no extra program ([#3905](https://github.com/CedarLoom/cedarloom/issues/3905)) ([b1c5043](https://github.com/CedarLoom/cedarloom/commit/b1c5043932b7bb322e41042d8b3af2e1cc8c1492))
* **gitlab:** projects in subgroups work wherever a repository is named ([#3923](https://github.com/CedarLoom/cedarloom/issues/3923)) ([9aa4caa](https://github.com/CedarLoom/cedarloom/commit/9aa4caa6a3005b5aac84d5107398b9f35edeb5da))
* **hosts:** a Copilot CLI worker keeps its own sign-in, and a test runs the real CLI ([#3906](https://github.com/CedarLoom/cedarloom/issues/3906)) ([4e2dfd3](https://github.com/CedarLoom/cedarloom/commit/4e2dfd3ea85fb53d038abb5dc2bf32955733fd33))
* set an organization's work mode and let its projects follow it ([#3882](https://github.com/CedarLoom/cedarloom/issues/3882)) ([488fee0](https://github.com/CedarLoom/cedarloom/commit/488fee0b20c6a827b99d081c7401390490fc0c65))
* support Gitea 29.0, and test every agent on its real CLI by hand ([#3915](https://github.com/CedarLoom/cedarloom/issues/3915)) ([f6b5f78](https://github.com/CedarLoom/cedarloom/commit/f6b5f78d0d1941acb1c5f2bd92ab6e06adf65843))
* the guard also covers OpenCode 2.7's Code Mode and API ([#3920](https://github.com/CedarLoom/cedarloom/issues/3920)) ([e49a3ca](https://github.com/CedarLoom/cedarloom/commit/e49a3cae34ece241ffeb059922cff9092f554b1e))
* three work modes, off, maintain and active, and a project that is off stays in every list ([#3880](https://github.com/CedarLoom/cedarloom/issues/3880)) ([54d7bc6](https://github.com/CedarLoom/cedarloom/commit/54d7bc624498d58c09377e1624eef70a9a5df195))
* **watcher:** a question is answered and an idea filed from Discord ([#3871](https://github.com/CedarLoom/cedarloom/issues/3871)) ([5ef0729](https://github.com/CedarLoom/cedarloom/commit/5ef0729a91dc8d7326b0acadfd7ef6caa7b673b1))
* **watcher:** a question is answered and an idea filed from Slack ([#3870](https://github.com/CedarLoom/cedarloom/issues/3870)) ([d16a911](https://github.com/CedarLoom/cedarloom/commit/d16a911b2075b7e2c50182143881148ee18efa81))


### Bug fixes

* **app:** a German reader gets the settings in German ([#3884](https://github.com/CedarLoom/cedarloom/issues/3884)) ([140e5dd](https://github.com/CedarLoom/cedarloom/commit/140e5dd908e5959bdabe0bcb3b61b67241a7ea5b))
* **app:** a phone keeps room for the page, on its side and with large text ([#3866](https://github.com/CedarLoom/cedarloom/issues/3866)) ([679f532](https://github.com/CedarLoom/cedarloom/commit/679f532b012e496c5bb70d11e41aa45db1ede344))
* **app:** a project's page carries its name, and a failed run is marked ([#3881](https://github.com/CedarLoom/cedarloom/issues/3881)) ([7805737](https://github.com/CedarLoom/cedarloom/commit/780573751e1f67f2f14a1a5d184407f7075bf299))
* **app:** a work mode change that fails partway names the repositories already changed ([#3918](https://github.com/CedarLoom/cedarloom/issues/3918)) ([cf5ab70](https://github.com/CedarLoom/cedarloom/commit/cf5ab70da2b2a632ff4f266257c724ced7727dfc))
* **app:** keep charts and bench results readable at every size ([#3899](https://github.com/CedarLoom/cedarloom/issues/3899)) ([fe596a1](https://github.com/CedarLoom/cedarloom/commit/fe596a1f20b440f3346de8e88827172a9c8c50e5))
* **app:** on a phone no page keeps an empty line under its title ([#3868](https://github.com/CedarLoom/cedarloom/issues/3868)) ([8192fd6](https://github.com/CedarLoom/cedarloom/commit/8192fd6bbaba65129407f24491de9ff89f3a2cf4))
* **gitlab:** GitLab stays experimental until a live run on it is green ([#3924](https://github.com/CedarLoom/cedarloom/issues/3924)) ([e0b214f](https://github.com/CedarLoom/cedarloom/commit/e0b214feab1de95eaf2b7d35914515ee2aacd796))
* **watcher:** a chat action that gets no result says to check the tickets ([#3917](https://github.com/CedarLoom/cedarloom/issues/3917)) ([438cbde](https://github.com/CedarLoom/cedarloom/commit/438cbdec39395033b54096cf549b2d899896e30f))
* **watcher:** a repository that keeps refusing no longer holds back other alerts ([#3895](https://github.com/CedarLoom/cedarloom/issues/3895)) ([b5f024a](https://github.com/CedarLoom/cedarloom/commit/b5f024a2bb23e41eb642b877d67ba2be70061d59))


### Documentation

* **app:** the design of one page Projects by organization ([#3875](https://github.com/CedarLoom/cedarloom/issues/3875)) ([2995cf3](https://github.com/CedarLoom/cedarloom/commit/2995cf364a991c090778a9a70c48aa9b19a84da0))
* **app:** the design of the bench, from picking a task to reading the result ([#3887](https://github.com/CedarLoom/cedarloom/issues/3887)) ([11d2dd1](https://github.com/CedarLoom/cedarloom/commit/11d2dd12204d630694f2eca9de92eaeb15a4ca3f))
* **extensions:** an extension's scorer is a rubric, never a command ([#3896](https://github.com/CedarLoom/cedarloom/issues/3896)) ([56a68df](https://github.com/CedarLoom/cedarloom/commit/56a68dfb7119ff2bbdb31baf85478bd115ceba78))
* name three features in the changelog of 0.73.0 ([#3877](https://github.com/CedarLoom/cedarloom/issues/3877)) ([1ac68b3](https://github.com/CedarLoom/cedarloom/commit/1ac68b3f1ea995bdf6ccb41f0420218f3ad48c52))

## [0.73.0](https://github.com/CedarLoom/cedarloom/compare/v0.72.0...v0.73.0) (2026-12-30)


### ⚠ BREAKING CHANGES

* the addresses for notices leave the config file ([#3817](https://github.com/CedarLoom/cedarloom/issues/3817))
* a project asks for an outside extension at an exact commit ([#3818](https://github.com/CedarLoom/cedarloom/issues/3818))
* each project has one place in the config, and one command moves an old one there ([#3740](https://github.com/CedarLoom/cedarloom/issues/3740))
* a typo in a bench suite, scorer or extension manifest is refused by name, and each file states its version ([#3796](https://github.com/CedarLoom/cedarloom/issues/3796))
* **config:** a setting that can never do what it says is refused with its reason ([#3750](https://github.com/CedarLoom/cedarloom/issues/3750))
* **config:** a setting that goes up to or from a risk is one value ([#3738](https://github.com/CedarLoom/cedarloom/issues/3738))
* a team's lists show only your own work, and one watcher does the shared work ([#3718](https://github.com/CedarLoom/cedarloom/issues/3718))
* a switch turned on for one project counts, also when it is off for all projects ([#3733](https://github.com/CedarLoom/cedarloom/issues/3733))
* **config:** one setting decides which tickets a second agent reviews ([#3704](https://github.com/CedarLoom/cedarloom/issues/3704))
* an action judged at one risk takes one answer, not four of which three are never read ([#3716](https://github.com/CedarLoom/cedarloom/issues/3716))
* one setting decides what merges by itself, so no two of them cancel each other ([#3698](https://github.com/CedarLoom/cedarloom/issues/3698))
* **cli:** make --help safe and short, name wrong options and take a tracker's KEY-n in every task command ([#3695](https://github.com/CedarLoom/cedarloom/issues/3695))

### Features

* a project asks for an outside extension at an exact commit ([#3818](https://github.com/CedarLoom/cedarloom/issues/3818)) ([e36d3c2](https://github.com/CedarLoom/cedarloom/commit/e36d3c2c6607be3e798302b9578b57e08047348e))
* a setting of an extension can go back to its default ([#3747](https://github.com/CedarLoom/cedarloom/issues/3747)) ([3d7c30c](https://github.com/CedarLoom/cedarloom/commit/3d7c30c168105518c157abf238f78f7462e87044))
* a switch turned on for one project counts, also when it is off for all projects ([#3733](https://github.com/CedarLoom/cedarloom/issues/3733)) ([8270dea](https://github.com/CedarLoom/cedarloom/commit/8270deac9359e42e1c4fc5cf662ab5cb45b6fc91))
* a team's lists show only your own work, and one watcher does the shared work ([#3718](https://github.com/CedarLoom/cedarloom/issues/3718)) ([3f73063](https://github.com/CedarLoom/cedarloom/commit/3f7306331746aa19617573d4f62cb9bff7c631f7))
* a typo in a bench suite, scorer or extension manifest is refused by name, and each file states its version ([#3796](https://github.com/CedarLoom/cedarloom/issues/3796)) ([0ee6196](https://github.com/CedarLoom/cedarloom/commit/0ee6196ab9165499530cbe1d93dc0a5614dafbf9))
* an action judged at one risk takes one answer, not four of which three are never read ([#3716](https://github.com/CedarLoom/cedarloom/issues/3716)) ([7d1baaa](https://github.com/CedarLoom/cedarloom/commit/7d1baaa8905e44095f0e378594f21194689f6521))
* **app:** add, try and switch your own checks in Kaizen ([#3860](https://github.com/CedarLoom/cedarloom/issues/3860)) ([2f40090](https://github.com/CedarLoom/cedarloom/commit/2f4009075e09bad2537ff627c5373a544c753a03))
* **app:** an open pull request and its task run on your computer with Try this change ([#3855](https://github.com/CedarLoom/cedarloom/issues/3855)) ([ffa872d](https://github.com/CedarLoom/cedarloom/commit/ffa872da684f3d070bc4d550545374139118016d))
* **app:** end Home after Finished, show a clear first screen and filter the Inbox in one row ([#3702](https://github.com/CedarLoom/cedarloom/issues/3702)) ([df46d57](https://github.com/CedarLoom/cedarloom/commit/df46d57ae8bafb1e3c7de4e711db301aabc57072))
* **app:** every setting is one row that says where its value comes from ([#3739](https://github.com/CedarLoom/cedarloom/issues/3739)) ([f328b37](https://github.com/CedarLoom/cedarloom/commit/f328b3782f7325a4eabcbc34d02db73af2afbe47))
* **app:** file an idea from the Tickets tab and have it planned ([#3732](https://github.com/CedarLoom/cedarloom/issues/3732)) ([6be3cbc](https://github.com/CedarLoom/cedarloom/commit/6be3cbcde260d6b4f276291b88847f02441ef82c))
* **app:** give the settings nine topics, an entry page and one search ([#3748](https://github.com/CedarLoom/cedarloom/issues/3748)) ([c65c99f](https://github.com/CedarLoom/cedarloom/commit/c65c99f850d6a7c6969afd432edcb7251439811c))
* **app:** Home shows the factory map of every task first again ([#3852](https://github.com/CedarLoom/cedarloom/issues/3852)) ([40a8fb0](https://github.com/CedarLoom/cedarloom/commit/40a8fb0afb937c66ee93e16e6ebb5567f8236f68))
* **app:** one place switch for all projects, an organization or a project ([#3867](https://github.com/CedarLoom/cedarloom/issues/3867)) ([9d2b4b2](https://github.com/CedarLoom/cedarloom/commit/9d2b4b20d7d168e3e14765769329f6bd2ecdf577))
* **app:** settings ask at the row, and only when a change lets more happen ([#3749](https://github.com/CedarLoom/cedarloom/issues/3749)) ([562838b](https://github.com/CedarLoom/cedarloom/commit/562838b334d05fbffb385264fcd1c942a2f155d3))
* **app:** show limits beside the use now, pick a model per risk and find guard rules that are off first ([#3753](https://github.com/CedarLoom/cedarloom/issues/3753)) ([f25d7a2](https://github.com/CedarLoom/cedarloom/commit/f25d7a20dd82590e6606d6984c8fa87c2fc2c108))
* **app:** show what CedarLoom does alone on a project's page, per risk ([#3707](https://github.com/CedarLoom/cedarloom/issues/3707)) ([4d7268b](https://github.com/CedarLoom/cedarloom/commit/4d7268b58642eac1e82e2dff12310ba3189f661b))
* **app:** sliders replace the table that hid up to which risk CedarLoom acts alone ([#3751](https://github.com/CedarLoom/cedarloom/issues/3751)) ([4ba978f](https://github.com/CedarLoom/cedarloom/commit/4ba978f3626763b930eab333454cedf1898612bf))
* **app:** sliders set from which risk up each review step runs, and branch rules are one table ([#3755](https://github.com/CedarLoom/cedarloom/issues/3755)) ([30a99b2](https://github.com/CedarLoom/cedarloom/commit/30a99b218e885967ba8f57fd0661687c80c02d79))
* **app:** the Inbox shows on a phone what to press and keeps a critical merge's facts in sight ([#3813](https://github.com/CedarLoom/cedarloom/issues/3813)) ([d231c75](https://github.com/CedarLoom/cedarloom/commit/d231c75a0f14567cada3bc49b8fdd8ff942972f3))
* **app:** the Scores tab of Kaizen shows how good each check came out ([#3850](https://github.com/CedarLoom/cedarloom/issues/3850)) ([d582de1](https://github.com/CedarLoom/cedarloom/commit/d582de17717714ba579f8e2b1cd52061a296294f))
* **app:** the top bar is one quiet row, with a button for the theme ([#3846](https://github.com/CedarLoom/cedarloom/issues/3846)) ([36ce35b](https://github.com/CedarLoom/cedarloom/commit/36ce35b26193b25c5d99605413070ac3d6f2e6ed))
* **bench:** models are added to a run with one tap, not typed row by row ([#3845](https://github.com/CedarLoom/cedarloom/issues/3845)) ([98f42fc](https://github.com/CedarLoom/cedarloom/commit/98f42fcab7f9d261d6f559c4e03c53bbac7f1d69))
* cedarloom try runs a pull request on your own computer and cleans up after it ([#3821](https://github.com/CedarLoom/cedarloom/issues/3821)) ([ead9dd0](https://github.com/CedarLoom/cedarloom/commit/ead9dd0324482cc1ae07c760dffd994db078d2c9))
* cedarloom try shows a pull request's preview link where the host lists one ([#3853](https://github.com/CedarLoom/cedarloom/issues/3853)) ([685fde4](https://github.com/CedarLoom/cedarloom/commit/685fde4e3d0607c77d96a65a1823dcc88f9d607b))
* **cli:** file a rough idea with issue new --idea and have it planned ([#3696](https://github.com/CedarLoom/cedarloom/issues/3696)) ([abb0a54](https://github.com/CedarLoom/cedarloom/commit/abb0a54354d1486cf667757b915791dd21dc3521))
* **cli:** make --help safe and short, name wrong options and take a tracker's KEY-n in every task command ([#3695](https://github.com/CedarLoom/cedarloom/issues/3695)) ([ff76d66](https://github.com/CedarLoom/cedarloom/commit/ff76d66ad0eb0363ea1c4dc9961d816e6d8ccb90))
* **cli:** start every page with cedarloom setup and shorten what it prints ([#3697](https://github.com/CedarLoom/cedarloom/issues/3697)) ([31fed15](https://github.com/CedarLoom/cedarloom/commit/31fed1598541de1ea8ce15aa5c430901568ce828))
* **config:** a setting that goes up to or from a risk is one value ([#3738](https://github.com/CedarLoom/cedarloom/issues/3738)) ([236a50f](https://github.com/CedarLoom/cedarloom/commit/236a50fb82e438bf1c536ae3e3d2a3b198f5c674))
* **config:** one setting decides which tickets a second agent reviews ([#3704](https://github.com/CedarLoom/cedarloom/issues/3704)) ([b35d8b7](https://github.com/CedarLoom/cedarloom/commit/b35d8b72f18e484c05e42fb50151041bcb2b9869))
* each project has one place in the config, and one command moves an old one there ([#3740](https://github.com/CedarLoom/cedarloom/issues/3740)) ([deb1314](https://github.com/CedarLoom/cedarloom/commit/deb1314ccb9a123624e0feebf832baeb9b1a4d5f))
* **guard:** the guard knows every shell, file and agent tool of Copilot CLI ([#3794](https://github.com/CedarLoom/cedarloom/issues/3794)) ([1588ef3](https://github.com/CedarLoom/cedarloom/commit/1588ef3f1c8cc9e771f535bff78337ec330dca19))
* history says who decided and on which computer ([#3822](https://github.com/CedarLoom/cedarloom/issues/3822)) ([e2bb2cb](https://github.com/CedarLoom/cedarloom/commit/e2bb2cbc8b649a73fe05afed209268300a81cae2))
* **hosts:** the real OpenCode is tested every week against a server that plays the model ([#3833](https://github.com/CedarLoom/cedarloom/issues/3833)) ([69cc73f](https://github.com/CedarLoom/cedarloom/commit/69cc73f370dc89874f987414fce86322f07d60dd))
* **monitor:** your own checks, as a rubric or a script, tried on finished tasks first ([#3854](https://github.com/CedarLoom/cedarloom/issues/3854)) ([74460e6](https://github.com/CedarLoom/cedarloom/commit/74460e6de232b0caa5ea2aefd32ef7e64b1b8c0f))
* one setting decides what merges by itself, so no two of them cancel each other ([#3698](https://github.com/CedarLoom/cedarloom/issues/3698)) ([e04e751](https://github.com/CedarLoom/cedarloom/commit/e04e7514caa8e1408229398ec90e7929330be483))
* open models also work when the watcher runs in the background ([#3815](https://github.com/CedarLoom/cedarloom/issues/3815)) ([996ff4f](https://github.com/CedarLoom/cedarloom/commit/996ff4f839027b223f0d6d5a33d63c1f128abffb))
* rate limits and left-over claims are handled on every host ([#3816](https://github.com/CedarLoom/cedarloom/issues/3816)) ([dcb0962](https://github.com/CedarLoom/cedarloom/commit/dcb0962ea58ac8d0cee66e5574d138c18a7012d4))
* text from outside starts no work until you release it ([#3809](https://github.com/CedarLoom/cedarloom/issues/3809)) ([34c0156](https://github.com/CedarLoom/cedarloom/commit/34c01567219f374ea2f0debb76f207520150235a))
* the addresses for notices leave the config file ([#3817](https://github.com/CedarLoom/cedarloom/issues/3817)) ([1478e6c](https://github.com/CedarLoom/cedarloom/commit/1478e6c953c79f4359ec8980540d214aa13f8a79))
* the review settings alone decide the watcher's own review ([#3745](https://github.com/CedarLoom/cedarloom/issues/3745)) ([8526cc1](https://github.com/CedarLoom/cedarloom/commit/8526cc15a2cafa21ed8f765a932b1cf76f78aea7))
* **watcher:** a question is answered and an idea filed from Telegram ([#3834](https://github.com/CedarLoom/cedarloom/issues/3834)) ([7ed43b9](https://github.com/CedarLoom/cedarloom/commit/7ed43b9bbc77880c4c2cb80123f4ba0d3f13458b))
* **watcher:** a ticket can wait until a ticket of another repository is closed or released ([#3829](https://github.com/CedarLoom/cedarloom/issues/3829)) ([8cbb209](https://github.com/CedarLoom/cedarloom/commit/8cbb2099c14cb8710ec56409010d46dc1e5669c6))
* **watcher:** a ticket stays blocked when the ticket it waits for was closed without its work ([#3820](https://github.com/CedarLoom/cedarloom/issues/3820)) ([ab43cf9](https://github.com/CedarLoom/cedarloom/commit/ab43cf9e1a969cbf51d3b30a8cc52ec7547eeba7))
* **watcher:** an alert from Sentry, PagerDuty or a script becomes a ticket without a model call ([#3825](https://github.com/CedarLoom/cedarloom/issues/3825)) ([a632b09](https://github.com/CedarLoom/cedarloom/commit/a632b09d641ed757b9f3efd44d0ad29c5fa7586b))
* **watcher:** Azure DevOps works with a short-lived Microsoft Entra token ([#3823](https://github.com/CedarLoom/cedarloom/issues/3823)) ([3fa2f34](https://github.com/CedarLoom/cedarloom/commit/3fa2f34bbeb4156b470651f5bb6092788d87be7e))
* **watcher:** notices go to Slack, Discord, Teams and Google Chat ([#3859](https://github.com/CedarLoom/cedarloom/issues/3859)) ([9d37420](https://github.com/CedarLoom/cedarloom/commit/9d37420e65f9e1199b8a4e44bf09b325573e747f))
* **watcher:** refine files several tickets when one idea holds several deliverables ([#3699](https://github.com/CedarLoom/cedarloom/issues/3699)) ([144fb5b](https://github.com/CedarLoom/cedarloom/commit/144fb5b348df0aa9d49b94624bad41049651782c))
* **watcher:** refine files the parts of an idea in the repositories it names ([#3847](https://github.com/CedarLoom/cedarloom/issues/3847)) ([db73e7b](https://github.com/CedarLoom/cedarloom/commit/db73e7b13484c1ebca6fc551c057c228af335e35))
* what passes on a real server every week counts as supported ([#3839](https://github.com/CedarLoom/cedarloom/issues/3839)) ([a40c9b2](https://github.com/CedarLoom/cedarloom/commit/a40c9b26238422c15f7f47347c95561cbe67f7c3))
* **workflow:** a review can no longer skip the specs check in silence ([#3831](https://github.com/CedarLoom/cedarloom/issues/3831)) ([daed4c4](https://github.com/CedarLoom/cedarloom/commit/daed4c4479699ce81f32562bf8902b020696672b))


### Bug fixes

* **app:** a new user sees every first step and no false alarm ([#3819](https://github.com/CedarLoom/cedarloom/issues/3819)) ([627bdec](https://github.com/CedarLoom/cedarloom/commit/627bdec4c72dc710d2cbcb61b19388c78381ef02))
* **app:** count questions, failures and cost correctly ([#3694](https://github.com/CedarLoom/cedarloom/issues/3694)) ([6415c68](https://github.com/CedarLoom/cedarloom/commit/6415c687b8a6cff6d00655426c6dc62796c931b8))
* **app:** keep a row in a list short on a phone and tables wide ([#3812](https://github.com/CedarLoom/cedarloom/issues/3812)) ([9f90eb4](https://github.com/CedarLoom/cedarloom/commit/9f90eb4cc80b034863b87c2308eac659a1198d5f))
* **app:** make the app's switches show and do what they say ([#3692](https://github.com/CedarLoom/cedarloom/issues/3692)) ([0980735](https://github.com/CedarLoom/cedarloom/commit/09807351a9aeb3d5e5739b8fbff312edfdeb8242))
* **app:** name the settings already set when applying a bench result is refused ([#3691](https://github.com/CedarLoom/cedarloom/issues/3691)) ([d5926e6](https://github.com/CedarLoom/cedarloom/commit/d5926e6ab4f4841e8ee086918a98a36d80ac13b1))
* **app:** run trigger writes one after another, so a save cannot undo a disable ([#3690](https://github.com/CedarLoom/cedarloom/issues/3690)) ([61efa35](https://github.com/CedarLoom/cedarloom/commit/61efa35518e069de88ee0b4e442c55f395e89af5))
* **app:** settings rows keep no empty room and move nothing on a change ([#3863](https://github.com/CedarLoom/cedarloom/issues/3863)) ([db11229](https://github.com/CedarLoom/cedarloom/commit/db11229f188e171690d779b1b434c3d971e42150))
* **app:** the Inbox shows no approval that nobody can give ([#3849](https://github.com/CedarLoom/cedarloom/issues/3849)) ([c095567](https://github.com/CedarLoom/cedarloom/commit/c0955671173273553e3dfb8188199044e5154535))
* **app:** the key in a tooltip of the top bar is as large as other small text ([#3864](https://github.com/CedarLoom/cedarloom/issues/3864)) ([95f39b1](https://github.com/CedarLoom/cedarloom/commit/95f39b11e07ce33217daa2e8f4b8fc48387decfc))
* **cli:** setup with Codex alone proposes Claude Code and goes on after No ([#3689](https://github.com/CedarLoom/cedarloom/issues/3689)) ([794e77a](https://github.com/CedarLoom/cedarloom/commit/794e77abb76de558430b6aaf048b11a7bdc4fd39))
* **config:** a setting that can never do what it says is refused with its reason ([#3750](https://github.com/CedarLoom/cedarloom/issues/3750)) ([cebbc17](https://github.com/CedarLoom/cedarloom/commit/cebbc17070c4fe4dc77303f1c1c48c9d1f6a9954))
* **guard:** read OpenCode's plugin key as OpenCode 2 does ([#3703](https://github.com/CedarLoom/cedarloom/issues/3703)) ([f81995c](https://github.com/CedarLoom/cedarloom/commit/f81995cd50bb3113e78a7ae8ba9c511c211531b5))
* **guard:** refuse turning CedarLoom off in OpenCode 2's settings ([#3685](https://github.com/CedarLoom/cedarloom/issues/3685)) ([229e5bc](https://github.com/CedarLoom/cedarloom/commit/229e5bc3073c0955df9b2bf0d753d73255f593b5))
* **hosts:** an OpenCode worker starts on its own server and waits at every usage limit ([#3810](https://github.com/CedarLoom/cedarloom/issues/3810)) ([2c07c9a](https://github.com/CedarLoom/cedarloom/commit/2c07c9a874657b850526edddec2ee2cd5f1d1b9b))
* **monitor:** Kaizen no longer fails runs that did the work right ([#3848](https://github.com/CedarLoom/cedarloom/issues/3848)) ([3884138](https://github.com/CedarLoom/cedarloom/commit/38841387ab83b185baeb691719e07e50f619b020))
* name the reviewers of the task's risk and keep the verdicts Kaizen's removal proposals need ([#3715](https://github.com/CedarLoom/cedarloom/issues/3715)) ([5e1efbe](https://github.com/CedarLoom/cedarloom/commit/5e1efbe53b551f6b695c2eb2261e49b2f1efadc7))
* promise only the reviews and fixes that happen by default ([#3688](https://github.com/CedarLoom/cedarloom/issues/3688)) ([719e2ab](https://github.com/CedarLoom/cedarloom/commit/719e2ab8ab40e6cf48761986dc16dc96f4009efd))
* **providers:** Jira tickets close by the step that fits, and Linear sees merge requests ([#3814](https://github.com/CedarLoom/cedarloom/issues/3814)) ([9a35e32](https://github.com/CedarLoom/cedarloom/commit/9a35e324bfb1a613979933384aba4c6cdeab239b))
* **shared:** refuse one more git config key that runs a program ([#3680](https://github.com/CedarLoom/cedarloom/issues/3680)) ([91e712b](https://github.com/CedarLoom/cedarloom/commit/91e712b71c83921c5ef3984ad69419694756d0f9))
* **skills:** give every agent the mishap line and hand over the commands the guard refuses ([#3693](https://github.com/CedarLoom/cedarloom/issues/3693)) ([166967b](https://github.com/CedarLoom/cedarloom/commit/166967b96e31fd0c8688aa6538867558327f5c1f))
* **trackers:** a ticket with a long history can still be trusted ([#3824](https://github.com/CedarLoom/cedarloom/issues/3824)) ([fd3256c](https://github.com/CedarLoom/cedarloom/commit/fd3256ceeade19080be749e13f3355badcfb3c1d))
* **watcher:** a flow run goes on when its restack conflicts or its follow-up is cut off after a push ([#3711](https://github.com/CedarLoom/cedarloom/issues/3711)) ([7a949d2](https://github.com/CedarLoom/cedarloom/commit/7a949d2fce0f479399b9f7d190a85b33d732482e))
* **watcher:** blame no host or worker for the time a turn holds the loop ([#3708](https://github.com/CedarLoom/cedarloom/issues/3708)) ([9c96d38](https://github.com/CedarLoom/cedarloom/commit/9c96d38883d118b1fbae95bbb93a8b412198a765))
* **watcher:** the lowest pull request of a stack merges by itself ([#3811](https://github.com/CedarLoom/cedarloom/issues/3811)) ([7892357](https://github.com/CedarLoom/cedarloom/commit/78923579982ab8b156b592a38321cf3475ad620b))
* **watcher:** with a merge queue, a green pull request on an outdated test merge no longer ends at the owner ([#3744](https://github.com/CedarLoom/cedarloom/issues/3744)) ([ce436ef](https://github.com/CedarLoom/cedarloom/commit/ce436ef42efcfbcbc380fa7f925de2b550f4e2d9))


### Documentation

* **app:** add the design of the settings ([#3719](https://github.com/CedarLoom/cedarloom/issues/3719)) ([99da232](https://github.com/CedarLoom/cedarloom/commit/99da232d70c92322d2570d625756526f0d0f2874))
* **cli:** fix the link to merge keep in the update page ([#3736](https://github.com/CedarLoom/cedarloom/issues/3736)) ([f7c470d](https://github.com/CedarLoom/cedarloom/commit/f7c470d2b951bffacf6b9503315e0060a271567c))

## [0.72.0](https://github.com/CedarLoom/cedarloom/compare/v0.71.0...v0.72.0) (2026-12-29)


### Features

* **cli:** share one trigger, guard rule, level, model role or label as a file ([#3646](https://github.com/CedarLoom/cedarloom/issues/3646)) ([d68f8c0](https://github.com/CedarLoom/cedarloom/commit/d68f8c029fffc3bb5d8318e9ea1bfc70695cd7ea))
* **watcher:** a ticket's pictures reach the worker as files ([#3650](https://github.com/CedarLoom/cedarloom/issues/3650)) ([97e8638](https://github.com/CedarLoom/cedarloom/commit/97e8638ba649d48d3f491a9cd4ef8ac281139c81))
* **watcher:** each teammate's watcher takes only its own tickets and pull requests ([#3649](https://github.com/CedarLoom/cedarloom/issues/3649)) ([a15682c](https://github.com/CedarLoom/cedarloom/commit/a15682c91968c49739dda0f8a026343d7914b7a2))
* **watcher:** limit the tokens a host, owner or repository uses per week ([#3647](https://github.com/CedarLoom/cedarloom/issues/3647)) ([78e0327](https://github.com/CedarLoom/cedarloom/commit/78e0327541c9210b574b5fbf16cd6bd2cb577cc1))


### Bug fixes

* **cli:** name a Codex config.toml that cannot be read instead of taking it as empty ([#3659](https://github.com/CedarLoom/cedarloom/issues/3659)) ([64c91a8](https://github.com/CedarLoom/cedarloom/commit/64c91a8db81bca34e6832cde7f6b3a50604c0e11))

## [0.71.0](https://github.com/CedarLoom/cedarloom/compare/v0.70.0...v0.71.0) (2026-12-28)


### ⚠ BREAKING CHANGES

* **cli:** send a note to a running worker ([#3630](https://github.com/CedarLoom/cedarloom/issues/3630))

### Features

* **app:** the History shows guard refusals and the decisions of runs, linked to their tasks ([#3633](https://github.com/CedarLoom/cedarloom/issues/3633)) ([ae1397c](https://github.com/CedarLoom/cedarloom/commit/ae1397c23ee3a8addc915c8cac572f1acc956865))
* **app:** the task page shows the cost per task, job and step ([#3621](https://github.com/CedarLoom/cedarloom/issues/3621)) ([465abcd](https://github.com/CedarLoom/cedarloom/commit/465abcd062e6ba25da7bc83613beb23c9ba3a5a8))
* **app:** what happened in a task is spread over several records, so one timeline shows it ([#3632](https://github.com/CedarLoom/cedarloom/issues/3632)) ([ad70b50](https://github.com/CedarLoom/cedarloom/commit/ad70b50d7c031eb570d10d6c8c0f98d3aceecbf1))
* **cli:** doctor checks the sandbox before a worker fails on it ([#3628](https://github.com/CedarLoom/cedarloom/issues/3628)) ([d731325](https://github.com/CedarLoom/cedarloom/commit/d731325cc5ecd4e52b9dbd46fc7783a033c13ef3))
* **cli:** retry a failed ticket or a stopped pull request in one step ([#3634](https://github.com/CedarLoom/cedarloom/issues/3634)) ([4653aa3](https://github.com/CedarLoom/cedarloom/commit/4653aa3d639508b2ee55269d7e50762ef5443324))
* **cli:** send a note to a running worker ([#3630](https://github.com/CedarLoom/cedarloom/issues/3630)) ([7a5c3df](https://github.com/CedarLoom/cedarloom/commit/7a5c3dfb16db82bc5ef00fae8506c33608842333))
* **cli:** setup and update install Codex's review agents, so none is missing or old unnoticed ([#3622](https://github.com/CedarLoom/cedarloom/issues/3622)) ([4333277](https://github.com/CedarLoom/cedarloom/commit/4333277850569336150c786b07ada0d5ad9d11e9))
* **cli:** setup installs the plugin on a computer where no agent has it yet ([#3623](https://github.com/CedarLoom/cedarloom/issues/3623)) ([ada5ddb](https://github.com/CedarLoom/cedarloom/commit/ada5ddb409a0574cc20c5ab3c3970821fd5ac328))
* **guard:** the action log names the session, repository and task of each line ([#3624](https://github.com/CedarLoom/cedarloom/issues/3624)) ([9e234ab](https://github.com/CedarLoom/cedarloom/commit/9e234abdd89f38dfef6e1a56c6b846676d36dd54))
* **history:** an agent's writes no longer look like the user's own ([#3620](https://github.com/CedarLoom/cedarloom/issues/3620)) ([28d724d](https://github.com/CedarLoom/cedarloom/commit/28d724ddfe372b23e9199893daf84503ebfa3036))
* **watcher:** a follow-up gets what a failed check outside GitHub Actions says ([#3627](https://github.com/CedarLoom/cedarloom/issues/3627)) ([e5893ed](https://github.com/CedarLoom/cedarloom/commit/e5893ed4febaf078a044b1506062370c5fc9cb6c))
* **watcher:** a merge waits where the Done when list misses an item or names a proof that does not exist ([#3629](https://github.com/CedarLoom/cedarloom/issues/3629)) ([7272d71](https://github.com/CedarLoom/cedarloom/commit/7272d71733c9ea7ebe5112eb5c00c89dcaee17f3))
* **watcher:** deleted and skipped tests of Python, Go, Rust, Ruby, Java, Kotlin, C# and PHP hold a merge ([#3626](https://github.com/CedarLoom/cedarloom/issues/3626)) ([a46356d](https://github.com/CedarLoom/cedarloom/commit/a46356df1dcbfed5420e1181da295b90ac79e886))


### Bug fixes

* **watcher:** a running task shows its CI, reviews and parallel steps, and the cleanup loses no record ([#3631](https://github.com/CedarLoom/cedarloom/issues/3631)) ([b86cd34](https://github.com/CedarLoom/cedarloom/commit/b86cd34b30dda88371fc91f3f008d0de0acbc06a))
* **watcher:** the task page shows what every agent does while it works, one line per message and tool call ([#3625](https://github.com/CedarLoom/cedarloom/issues/3625)) ([94e8cf8](https://github.com/CedarLoom/cedarloom/commit/94e8cf8c10fb97586cc9a79037c4ecdec3806ce8))

## [0.70.0](https://github.com/CedarLoom/cedarloom/compare/v0.69.0...v0.70.0) (2026-12-28)


### ⚠ BREAKING CHANGES

* **hosts:** Claude Code 2.1.354 is the minimum, so a worker no longer ends before its subagents report ([#3597](https://github.com/CedarLoom/cedarloom/issues/3597))
* code, configs and labels hold no old names ([#3578](https://github.com/CedarLoom/cedarloom/issues/3578))
* **providers:** setup on Gitea and Forgejo works by the docs, and a missing token or right is named ([#3509](https://github.com/CedarLoom/cedarloom/issues/3509))

### Features

* code, configs and labels hold no old names ([#3578](https://github.com/CedarLoom/cedarloom/issues/3578)) ([a31a7f9](https://github.com/CedarLoom/cedarloom/commit/a31a7f9c483013216ab697a9e59aa03cee0ae410))
* **monitor:** kaizen proposes a check where a written rule was ignored ([#3588](https://github.com/CedarLoom/cedarloom/issues/3588)) ([14c3513](https://github.com/CedarLoom/cedarloom/commit/14c3513e4b664ea6ad8e996f737841a19255b020))
* **site:** llms.txt is written from the site's pages ([#3570](https://github.com/CedarLoom/cedarloom/issues/3570)) ([43d9759](https://github.com/CedarLoom/cedarloom/commit/43d9759a7634d4ff1ae16b996e1c59bbe8639edd))
* **watcher:** a command solves changed pictures and generated files before an agent starts ([#3538](https://github.com/CedarLoom/cedarloom/issues/3538)) ([680f599](https://github.com/CedarLoom/cedarloom/commit/680f599450336296bb3ae5771206f154846ad98b))
* **watcher:** a worker's brief holds only what its step uses ([#3550](https://github.com/CedarLoom/cedarloom/issues/3550)) ([6db4985](https://github.com/CedarLoom/cedarloom/commit/6db4985d86e753eba687f08bf3d012377bef7464))
* **watcher:** one broken check in the merge queue no longer holds up every ready pull request ([#3533](https://github.com/CedarLoom/cedarloom/issues/3533)) ([b19a3e4](https://github.com/CedarLoom/cedarloom/commit/b19a3e4cc21dfdad16d8f414712fc48026cf3347))
* **watcher:** the watcher runs with any one agent, without Claude Code ([#3598](https://github.com/CedarLoom/cedarloom/issues/3598)) ([8733920](https://github.com/CedarLoom/cedarloom/commit/873392023aaf1a736dd5e66af170ba3889591682))


### Bug fixes

* **app:** automatic runs have titles, and texts and empty pages say what holds ([#3566](https://github.com/CedarLoom/cedarloom/issues/3566)) ([ea50446](https://github.com/CedarLoom/cedarloom/commit/ea5044624b29873902a83347e7099779d8c6009b))
* **app:** Escape, a doomed approval, work mode Undo, the first project and two tab names ([#3513](https://github.com/CedarLoom/cedarloom/issues/3513)) ([e2ba28f](https://github.com/CedarLoom/cedarloom/commit/e2ba28f426d99c9de5c015a2b88ff2a8f6d6f0e7))
* **app:** links lead to the project's own host, not to github.com ([#3510](https://github.com/CedarLoom/cedarloom/issues/3510)) ([aee6513](https://github.com/CedarLoom/cedarloom/commit/aee651321b139032d6545d6a3ef2c1cc1af0d15f))
* **app:** the browser session is bound to the app's own address, port included ([#3589](https://github.com/CedarLoom/cedarloom/issues/3589)) ([050f74d](https://github.com/CedarLoom/cedarloom/commit/050f74d97bed3511fc5a4d29e80bdeb13cb193c7))
* **app:** the work mode menu and an owner's name fit a phone ([#3564](https://github.com/CedarLoom/cedarloom/issues/3564)) ([69c5169](https://github.com/CedarLoom/cedarloom/commit/69c5169b82fb73c38e12c402dbd881019c038edb))
* **azure:** a failed comment no longer loses the created pull request or the rest of its description ([#3495](https://github.com/CedarLoom/cedarloom/issues/3495)) ([40c14f0](https://github.com/CedarLoom/cedarloom/commit/40c14f0e6d1f203cd96a4c7ad85e7c4dcb9bb631))
* **azure:** a long description edited by another account than the opener stays whole ([#3493](https://github.com/CedarLoom/cedarloom/issues/3493)) ([6987f0e](https://github.com/CedarLoom/cedarloom/commit/6987f0e1a011c7425f211ca75fb4c366d67c26fc))
* **azure:** a work item is closed by the states of its own type ([#3498](https://github.com/CedarLoom/cedarloom/issues/3498)) ([de3b7e9](https://github.com/CedarLoom/cedarloom/commit/de3b7e94356dccef0eaa73ae78f41f9c2767eb5f))
* **cli:** cedarloom ext run runs a check at its flow point ([#3561](https://github.com/CedarLoom/cedarloom/issues/3561)) ([42d0560](https://github.com/CedarLoom/cedarloom/commit/42d056057ca2ddedc6a7734248b907161057e8d1))
* **cli:** cedarloom history --repo shows the actions on issues and pull requests ([#3560](https://github.com/CedarLoom/cedarloom/issues/3560)) ([a1f76c3](https://github.com/CedarLoom/cedarloom/commit/a1f76c3bb4564a64d9c383ac270dba18724695ca))
* **cli:** cedarloom stop works with a user config it cannot read ([#3552](https://github.com/CedarLoom/cedarloom/issues/3552)) ([637c1ca](https://github.com/CedarLoom/cedarloom/commit/637c1ca2972e7978e49ecd9d89c060d92339d960))
* **cli:** doctor and setup say that only the watcher needs Claude Code ([#3557](https://github.com/CedarLoom/cedarloom/issues/3557)) ([38794c5](https://github.com/CedarLoom/cedarloom/commit/38794c52bf8d4c08e6ca434a979420ffc31dc4be))
* **cli:** errors name what was wrong, and usage lines hold every option ([#3562](https://github.com/CedarLoom/cedarloom/issues/3562)) ([c3e48f5](https://github.com/CedarLoom/cedarloom/commit/c3e48f5d50a174a97806dae82ce84d77a9760e84))
* **flow:** a script step that leaves a background process keeps its verdict ([#3590](https://github.com/CedarLoom/cedarloom/issues/3590)) ([e29e8af](https://github.com/CedarLoom/cedarloom/commit/e29e8af1e6e3518bf18f31ee38b9b16a23dd546c))
* **gitea:** colleagues' change requests start a follow-up, and a draft or untested merge is no conflict ([#3508](https://github.com/CedarLoom/cedarloom/issues/3508)) ([c2cf9b6](https://github.com/CedarLoom/cedarloom/commit/c2cf9b6f64884c0ae75d2eaff1544430c237e9d3))
* **guard:** a refused command names the file tool as the way to write another file ([#3591](https://github.com/CedarLoom/cedarloom/issues/3591)) ([950113f](https://github.com/CedarLoom/cedarloom/commit/950113f9257643a14c5a8c37799a34b2671a4348))
* **guard:** cedarloom guard lock prints an error without a stack trace ([#3563](https://github.com/CedarLoom/cedarloom/issues/3563)) ([94192b3](https://github.com/CedarLoom/cedarloom/commit/94192b37d907b0d6e4cea63014fab53e8521fca2))
* **guard:** plain text, a throwaway repository and a read beside an edit are no longer refused ([#3531](https://github.com/CedarLoom/cedarloom/issues/3531)) ([0bb2be3](https://github.com/CedarLoom/cedarloom/commit/0bb2be342a7765126a0d859ce8e23164dc52b2a0))
* **hosts:** Claude Code 2.1.354 is the minimum, so a worker no longer ends before its subagents report ([#3597](https://github.com/CedarLoom/cedarloom/issues/3597)) ([e4860ee](https://github.com/CedarLoom/cedarloom/commit/e4860eee32f01ab6f23fff5e80756be60d22ad4f))
* **hosts:** Claude Code as an external reviewer can read the checkout ([#3587](https://github.com/CedarLoom/cedarloom/issues/3587)) ([725abdb](https://github.com/CedarLoom/cedarloom/commit/725abdb998f74b2b3fa32fc5da360adf482835c3))
* **monitor:** kaizen and health count only causes that are faults ([#3532](https://github.com/CedarLoom/cedarloom/issues/3532)) ([b9948e0](https://github.com/CedarLoom/cedarloom/commit/b9948e047d054c6b7025b61797b6518d66a80e33))
* **monitor:** the check for leftover processes counts only those whose parent has ended ([#3558](https://github.com/CedarLoom/cedarloom/issues/3558)) ([62833bb](https://github.com/CedarLoom/cedarloom/commit/62833bbec92a0391a6f01db7c8bc622342477ee3))
* **providers:** setup on Gitea and Forgejo works by the docs, and a missing token or right is named ([#3509](https://github.com/CedarLoom/cedarloom/issues/3509)) ([3d991c6](https://github.com/CedarLoom/cedarloom/commit/3d991c679f622fe86bd1e4a36644dc41ffecbe4a))
* **session:** a process a worker's test detached ends with the worker ([#3546](https://github.com/CedarLoom/cedarloom/issues/3546)) ([1b9bb50](https://github.com/CedarLoom/cedarloom/commit/1b9bb50f57e13bf9add97d1386da72e3390e1c02))
* **session:** a worker start without its agent's program goes to the next agent ([#3565](https://github.com/CedarLoom/cedarloom/issues/3565)) ([81af826](https://github.com/CedarLoom/cedarloom/commit/81af826f078fa2a5e0553e627d79737cff7bc00e))
* **setup:** setup proposes the build and review models of each risk class ([#3556](https://github.com/CedarLoom/cedarloom/issues/3556)) ([930df42](https://github.com/CedarLoom/cedarloom/commit/930df4229647c19b737f5521902da6a3525f9782))
* the guard's refusal, the settings and the provider matrix say what holds ([#3568](https://github.com/CedarLoom/cedarloom/issues/3568)) ([13abddf](https://github.com/CedarLoom/cedarloom/commit/13abddfede96d4e00495113d20fa00d5fc64ae87))
* **watcher:** a conflict or a merge of main no longer fails a finished build ([#3540](https://github.com/CedarLoom/cedarloom/issues/3540)) ([2fddfd8](https://github.com/CedarLoom/cedarloom/commit/2fddfd8647098c23a3af1297cea7cd6c510ef36f))
* **watcher:** a short outage no longer costs a finished build or a ready merge ([#3511](https://github.com/CedarLoom/cedarloom/issues/3511)) ([0ade9ad](https://github.com/CedarLoom/cedarloom/commit/0ade9adba342ff7725d60e72795d2f4774cc8712))
* **watcher:** a task a person took can be cancelled, and a discarded worktree keeps no rebase ([#3553](https://github.com/CedarLoom/cedarloom/issues/3553)) ([e59be89](https://github.com/CedarLoom/cedarloom/commit/e59be8927bb9eae064352ec07f1cfa0b726ac2fe))
* **watcher:** an open pull request keeps its review verdicts past the daily cleanup ([#3554](https://github.com/CedarLoom/cedarloom/issues/3554)) ([55960c8](https://github.com/CedarLoom/cedarloom/commit/55960c840a5ae36b7a05e6716d111e8c429bab8d))
* **watcher:** an unreadable run journal holds the merge, and a closed pull request is recorded once ([#3577](https://github.com/CedarLoom/cedarloom/issues/3577)) ([8344ea4](https://github.com/CedarLoom/cedarloom/commit/8344ea40fb17c4e8dc079d98fcd965a5b6f63974))
* **watcher:** cedarloom model reads the watcher's answer when it also logs a line ([#3555](https://github.com/CedarLoom/cedarloom/issues/3555)) ([4aa3241](https://github.com/CedarLoom/cedarloom/commit/4aa3241501d709276e3a812d9a44ffd972e29f54))
* **watcher:** conflicts in different files are solved side by side, and red CI waits for none ([#3529](https://github.com/CedarLoom/cedarloom/issues/3529)) ([bd8b3b3](https://github.com/CedarLoom/cedarloom/commit/bd8b3b33689f9ffff56003a51523e397732a7546))
* **watcher:** owner steps of a repository that is not watched are forgotten without a call ([#3596](https://github.com/CedarLoom/cedarloom/issues/3596)) ([1cafa8b](https://github.com/CedarLoom/cedarloom/commit/1cafa8b64695b212ba66a4c4fc6f3d5c7f326ccf))
* **watcher:** the usage cap counts cached input of GPT and Gemini models at its price ([#3586](https://github.com/CedarLoom/cedarloom/issues/3586)) ([48ed30e](https://github.com/CedarLoom/cedarloom/commit/48ed30e9d42657466085834d96f4bf129b0b802f))
* **watcher:** the watcher and a worker no longer wait for each other on one pull request ([#3528](https://github.com/CedarLoom/cedarloom/issues/3528)) ([b796cac](https://github.com/CedarLoom/cedarloom/commit/b796cac87b53c5b9b31eb379407e8c001271798b))
* **watcher:** workers test their own checkout and leave long suites to CI ([#3530](https://github.com/CedarLoom/cedarloom/issues/3530)) ([dbe70d3](https://github.com/CedarLoom/cedarloom/commit/dbe70d36a9b52da0e76c5924215327ecef23b9a5))


### Performance

* **app:** Accounts and bench suggestions show their last answer at once ([#3534](https://github.com/CedarLoom/cedarloom/issues/3534)) ([9839cb3](https://github.com/CedarLoom/cedarloom/commit/9839cb3dac1be0538095c5f35030d7f3800ee156))
* **watcher:** a slow repository, extension or worker start no longer holds up all other work ([#3547](https://github.com/CedarLoom/cedarloom/issues/3547)) ([5e008c0](https://github.com/CedarLoom/cedarloom/commit/5e008c00678c1508477119588af3d14a3f373353))


### Documentation

* **agents:** the child process rules name the file that holds sh, childEnv and escaped ([#3496](https://github.com/CedarLoom/cedarloom/issues/3496)) ([9488ac5](https://github.com/CedarLoom/cedarloom/commit/9488ac59afe90f42a2d44b4b8265b640ef730f8c))
* **cli:** list every check id of doctor --json ([#3494](https://github.com/CedarLoom/cedarloom/issues/3494)) ([95ad76d](https://github.com/CedarLoom/cedarloom/commit/95ad76d98af828b76d363c4f431266996e3a6d2b))
* final pass docs, README, reference pages and site ([#3575](https://github.com/CedarLoom/cedarloom/issues/3575)) ([b13fcd6](https://github.com/CedarLoom/cedarloom/commit/b13fcd6f84d71da0b969708c1ce5a50c42ac980a))
* **sandbox:** a Mac user can keep a container breakout out of their home folder ([#3549](https://github.com/CedarLoom/cedarloom/issues/3549)) ([5f7e99f](https://github.com/CedarLoom/cedarloom/commit/5f7e99f5b2d3e9297f39076110a4732ca7379c7a))
* **sandbox:** the token of gh's own sign-in does not belong in workers.tokens.github ([#3595](https://github.com/CedarLoom/cedarloom/issues/3595)) ([cac4246](https://github.com/CedarLoom/cedarloom/commit/cac4246bd00e9f2f1d6d175a56fc133f418b9715))
* **skills:** final pass docs, the skill texts name what exists ([#3569](https://github.com/CedarLoom/cedarloom/issues/3569)) ([3db7475](https://github.com/CedarLoom/cedarloom/commit/3db7475d653f79fa4fbb442d2cd20e401a91b2fe))

## [0.69.0](https://github.com/CedarLoom/cedarloom/compare/v0.68.0...v0.69.0) (2026-12-27)


### ⚠ BREAKING CHANGES

* **providers:** a Jira or Linear ticket created with a label starts, and Jira Cloud accounts are named by id ([#3460](https://github.com/CedarLoom/cedarloom/issues/3460))
* **kaizen:** mishaps follow CEDARLOOM_STATE_DIR ([#3394](https://github.com/CedarLoom/cedarloom/issues/3394))
* only promised schemas are published, and a colab/ model candidate is no longer skipped ([#3342](https://github.com/CedarLoom/cedarloom/issues/3342))

### Features

* a new user learns what CedarLoom does, what it will not do yet and how to stop it ([#3349](https://github.com/CedarLoom/cedarloom/issues/3349)) ([26090e2](https://github.com/CedarLoom/cedarloom/commit/26090e2d556a6b7e844369d16642a6025d338669))
* a running task shows as stuck after 30 minutes without output, not after 12 hours ([#3304](https://github.com/CedarLoom/cedarloom/issues/3304)) ([85acb70](https://github.com/CedarLoom/cedarloom/commit/85acb70a296240b6059eeb3da73f044ddc75a2c4))
* **app,cli:** stop one agent from the app, and the token limit offers only what it can set ([#3307](https://github.com/CedarLoom/cedarloom/issues/3307)) ([d168517](https://github.com/CedarLoom/cedarloom/commit/d168517ca31f0fd54144f84a5ec25f41f3a5dccc))
* **app:** a bench run asks with its cost before it starts and answers in one sentence ([#3374](https://github.com/CedarLoom/cedarloom/issues/3374)) ([cf92c49](https://github.com/CedarLoom/cedarloom/commit/cf92c49b8f08e53d7f5a9aff0b6b71459ef96cca))
* **app:** a changed flow is kept until you save or discard it, and its drawing is readable on a phone ([#3377](https://github.com/CedarLoom/cedarloom/issues/3377)) ([b827e0d](https://github.com/CedarLoom/cedarloom/commit/b827e0d4d22ff72f4c0f93d3015d1f03178a55ce))
* **app:** a guard rule is switched off only after a clear question, and accounts say when they are full again ([#3371](https://github.com/CedarLoom/cedarloom/issues/3371)) ([9c3269a](https://github.com/CedarLoom/cedarloom/commit/9c3269a96e419b37a28f076dc23e89f6cc2a97f8))
* **app:** a pull request shows its proof first, a project all it holds ([#3375](https://github.com/CedarLoom/cedarloom/issues/3375)) ([5c4ef3a](https://github.com/CedarLoom/cedarloom/commit/5c4ef3a1477e1c987237b2467cf3d5356526dd8d))
* **app:** a task opens beside its list, and a failed one says why ([#3368](https://github.com/CedarLoom/cedarloom/issues/3368)) ([74102a5](https://github.com/CedarLoom/cedarloom/commit/74102a54d4344175abdb6c5ef8741a6251b69435))
* **app:** an answer can be taken back for 10 seconds ([#3378](https://github.com/CedarLoom/cedarloom/issues/3378)) ([ab82d01](https://github.com/CedarLoom/cedarloom/commit/ab82d01cfd89e2e794dbd22d787756a94bf22703))
* **app:** each setting is one row that says from when it holds and how to undo it ([#3400](https://github.com/CedarLoom/cedarloom/issues/3400)) ([50b555b](https://github.com/CedarLoom/cedarloom/commit/50b555b45d468e9b02849b1b31a0fb20537f8a1d))
* **app:** every list opens, ticks and moves by mouse, key or thumb ([#3366](https://github.com/CedarLoom/cedarloom/issues/3366)) ([fd52f24](https://github.com/CedarLoom/cedarloom/commit/fd52f2435e5b7496d3f853f431607c31045fbad0))
* **app:** every page stands in one frame, where messages, questions and Undo move nothing ([#3357](https://github.com/CedarLoom/cedarloom/issues/3357)) ([1d50a2e](https://github.com/CedarLoom/cedarloom/commit/1d50a2e82146b814a9ff55ea76aa7bf3134ff3af))
* **app:** from every page one key opens what waits for you ([#3364](https://github.com/CedarLoom/cedarloom/issues/3364)) ([1521021](https://github.com/CedarLoom/cedarloom/commit/1521021d4582b10e1d2526bdc2b5a297a9cdfdcf))
* **app:** Health says in one sentence whether CedarLoom works, and an extension asks in the side column ([#3376](https://github.com/CedarLoom/cedarloom/issues/3376)) ([809dfea](https://github.com/CedarLoom/cedarloom/commit/809dfea8ea9379dabb1f0b501b8c4474cf744595))
* **app:** Home shows in one look what runs, what hangs and what it costs ([#3370](https://github.com/CedarLoom/cedarloom/issues/3370)) ([2a74271](https://github.com/CedarLoom/cedarloom/commit/2a74271d9b868a55a2d1db15a5d550fa17cf8668))
* **app:** Kaizen, Metrics and usage say what their figures show, and entries open beside the list ([#3372](https://github.com/CedarLoom/cedarloom/issues/3372)) ([dcaa5eb](https://github.com/CedarLoom/cedarloom/commit/dcaa5ebbe6f5792f6bf8408274ec511d7ac4f06f))
* **app:** sign in to each agent's own system account on the Accounts page ([#3425](https://github.com/CedarLoom/cedarloom/issues/3425)) ([f69199f](https://github.com/CedarLoom/cedarloom/commit/f69199f9f6809125e205e2a12d4590afb2a461f5))
* **app:** the Board lists every open ticket and sends one to be refined with one click ([#3478](https://github.com/CedarLoom/cedarloom/issues/3478)) ([4000790](https://github.com/CedarLoom/cedarloom/commit/4000790e3ce84b7763d85fa41ab144ebee5ce65c))
* **app:** the board shows and sets what each project starts, and any ticket goes first ([#3373](https://github.com/CedarLoom/cedarloom/issues/3373)) ([1afc3ac](https://github.com/CedarLoom/cedarloom/commit/1afc3ac2b824cdb845094ea091dcfdad80ca859f))
* **app:** the inbox shows what waits, its risk and its wait at a glance ([#3369](https://github.com/CedarLoom/cedarloom/issues/3369)) ([2205978](https://github.com/CedarLoom/cedarloom/commit/2205978610e90b3b73fd0f899d79854e105b791e))
* **app:** what you answer while the connection is broken is kept and goes out once it is back ([#3390](https://github.com/CedarLoom/cedarloom/issues/3390)) ([706728e](https://github.com/CedarLoom/cedarloom/commit/706728e88ea742c0e22d2af12e61e5a9cc7d0d91))
* **bench:** the report groups runs by what was active, two runs diff, and a regression becomes an attention entry ([#3414](https://github.com/CedarLoom/cedarloom/issues/3414)) ([ed429f2](https://github.com/CedarLoom/cedarloom/commit/ed429f20e03bd6585cb75643e3763474afe836e2))
* **cli:** cedarloom tickets lists every open ticket with where it stands and why ([#3426](https://github.com/CedarLoom/cedarloom/issues/3426)) ([6060ad3](https://github.com/CedarLoom/cedarloom/commit/6060ad3976da71af85ea3e2c907b81ce0c1b1e2a))
* **providers:** a Jira or Linear ticket created with a label starts, and Jira Cloud accounts are named by id ([#3460](https://github.com/CedarLoom/cedarloom/issues/3460)) ([6738526](https://github.com/CedarLoom/cedarloom/commit/6738526f094048e434862681f27eeb9a6eb566b3))
* **providers:** Jira works with an API token with scopes, at Atlassian's gateway ([#3449](https://github.com/CedarLoom/cedarloom/issues/3449)) ([a1bdcce](https://github.com/CedarLoom/cedarloom/commit/a1bdcce11a36465c651a6155143f26ffde6930ef))
* **sandbox:** a container worker can run under a stronger runtime such as gVisor ([#3428](https://github.com/CedarLoom/cedarloom/issues/3428)) ([40662bb](https://github.com/CedarLoom/cedarloom/commit/40662bb9e4aebfb3f52498c145fe1d2f91f419fe))
* **watcher:** GitHub tells your approval from an agent's through your GitHub App ([#3314](https://github.com/CedarLoom/cedarloom/issues/3314)) ([df0c0be](https://github.com/CedarLoom/cedarloom/commit/df0c0bea8c96a61c1457a82bf03588d6a4b6a5ed))


### Bug fixes

* **app:** a list is laid out by its own box, not by the window ([#3379](https://github.com/CedarLoom/cedarloom/issues/3379)) ([076f9ed](https://github.com/CedarLoom/cedarloom/commit/076f9ed37fe78eb1ad3b5c93b99b5e6f63bcfad9))
* **app:** a new flow is valid at once and the editor says what is missing ([#3448](https://github.com/CedarLoom/cedarloom/issues/3448)) ([4d74f5f](https://github.com/CedarLoom/cedarloom/commit/4d74f5fc2d04f9b0ccc5fe1469d1cf9ab50026da))
* **app:** a timeout or abort stops the whole command, not only the CLI process ([#3399](https://github.com/CedarLoom/cedarloom/issues/3399)) ([30fd45f](https://github.com/CedarLoom/cedarloom/commit/30fd45f7dc6f012c71017a5c45336d81bb1deffb))
* **app:** figures, titles, search and addresses lead where a reader expects ([#3446](https://github.com/CedarLoom/cedarloom/issues/3446)) ([32df99a](https://github.com/CedarLoom/cedarloom/commit/32df99a50a49617610622bedb858f0a3f2a36e94))
* **app:** nothing moves while a page loads, and the top bar holds at every width ([#3479](https://github.com/CedarLoom/cedarloom/issues/3479)) ([f3d7481](https://github.com/CedarLoom/cedarloom/commit/f3d748102d264586cc871164f39298f685d26095))
* **app:** opening another mishap keeps no error or spinner of the previous one ([#3422](https://github.com/CedarLoom/cedarloom/issues/3422)) ([70d9721](https://github.com/CedarLoom/cedarloom/commit/70d97215484edf55193ec924b8aad65feb2d2c9b))
* **app:** opening the app no longer runs cedarloom doctor each minute ([#3463](https://github.com/CedarLoom/cedarloom/issues/3463)) ([985a45e](https://github.com/CedarLoom/cedarloom/commit/985a45e86332ee45f5c278e8ab0754b8d8281b14))
* **app:** pnpm run screenshots refuses the pictures of a run of other code ([#3363](https://github.com/CedarLoom/cedarloom/issues/3363)) ([9778ab4](https://github.com/CedarLoom/cedarloom/commit/9778ab4379c2c796f4807fffa0c4ef033f82cd85))
* **app:** Problems is one list in the top bar and the Inbox, and each card leads to its task ([#3477](https://github.com/CedarLoom/cedarloom/issues/3477)) ([73e5f69](https://github.com/CedarLoom/cedarloom/commit/73e5f6934f77583e4e9f255b2eb141da872309e2))
* **app:** show the next step instead of an error before anything is set up ([#3445](https://github.com/CedarLoom/cedarloom/issues/3445)) ([74f7be8](https://github.com/CedarLoom/cedarloom/commit/74f7be829b3bf1256f86c3a9c6d76f817b840115))
* **app:** Tasks and Metrics open with thousands of finished tasks, and every page loads less ([#3461](https://github.com/CedarLoom/cedarloom/issues/3461)) ([4750c43](https://github.com/CedarLoom/cedarloom/commit/4750c437494abbace21754688be8e126d28f5f42))
* **app:** two answers to one gate in one request send only the last ([#3468](https://github.com/CedarLoom/cedarloom/issues/3468)) ([c2a64dd](https://github.com/CedarLoom/cedarloom/commit/c2a64ddda72fbef7926a71450eeee58b647ec918))
* **app:** Undo in the status line stays on its pixel in Firefox ([#3481](https://github.com/CedarLoom/cedarloom/issues/3481)) ([3ace7c7](https://github.com/CedarLoom/cedarloom/commit/3ace7c7d42f71b1e8cddaae45f791ecaa4d9948a))
* **app:** what you change or answer is no longer saved, lost or left unsent unsaid ([#3475](https://github.com/CedarLoom/cedarloom/issues/3475)) ([0ed9422](https://github.com/CedarLoom/cedarloom/commit/0ed94220805b750fe97deb7a89331493f043c5f6))
* **azure:** find pull requests by author and label additions beyond the first page ([#3409](https://github.com/CedarLoom/cedarloom/issues/3409)) ([31d6606](https://github.com/CedarLoom/cedarloom/commit/31d6606a70b44237d1f999b145ea827961b46e6f))
* **azure:** labels, states and types of Azure Boards tickets work in each process template ([#3442](https://github.com/CedarLoom/cedarloom/issues/3442)) ([f55adbd](https://github.com/CedarLoom/cedarloom/commit/f55adbd05110c954acb797e788028007ffe616c1))
* **azure:** texts, long descriptions, queued merges and expired logins work as on GitHub ([#3459](https://github.com/CedarLoom/cedarloom/issues/3459)) ([6823776](https://github.com/CedarLoom/cedarloom/commit/6823776f83ea94ee7c18454d50d29d2c415a8fb1))
* **cli:** a command finishes its work after its reader closes the pipe ([#3344](https://github.com/CedarLoom/cedarloom/issues/3344)) ([482b53e](https://github.com/CedarLoom/cedarloom/commit/482b53ea25ca540e4326ca79c8e5a44ff7eae995))
* **cli:** config compare and doctor count only a folder OpenCode can load as its install ([#3473](https://github.com/CedarLoom/cedarloom/issues/3473)) ([524b78c](https://github.com/CedarLoom/cedarloom/commit/524b78cf91b1b47f1f2395afcdf2c527f88e2990))
* **cli:** doctor, update and config compare read Codex's config with the plugin's reader ([#3470](https://github.com/CedarLoom/cedarloom/issues/3470)) ([ada4eab](https://github.com/CedarLoom/cedarloom/commit/ada4eab3f902842842eb86b677e083a3e5579cdf))
* **guard:** reads with sed, find, rg, uniq and cut in a watcher worktree pass beside the word extensions ([#3420](https://github.com/CedarLoom/cedarloom/issues/3420)) ([7ec1f65](https://github.com/CedarLoom/cedarloom/commit/7ec1f650d49b07934721003daf1d657398af0b03))
* **guard:** the guard reads more shell forms ([#3354](https://github.com/CedarLoom/cedarloom/issues/3354)) ([3262408](https://github.com/CedarLoom/cedarloom/commit/3262408aee4056c42dbb6319efea7ee760bd0a40))
* **kaizen:** mishaps follow CEDARLOOM_STATE_DIR ([#3394](https://github.com/CedarLoom/cedarloom/issues/3394)) ([9844a19](https://github.com/CedarLoom/cedarloom/commit/9844a19939fcb8a276b2a53bdebd9277052aa3e1))
* **providers:** a Gitea or Forgejo diff that ends in error-like JSON is read, not dropped ([#3417](https://github.com/CedarLoom/cedarloom/issues/3417)) ([eed882c](https://github.com/CedarLoom/cedarloom/commit/eed882cb7272a7b4413078bf5aaa4aa1a2f2a263))
* **providers:** a Jira ticket keeps its checkboxes, and its links and done state mean what Jira shows ([#3444](https://github.com/CedarLoom/cedarloom/issues/3444)) ([7572cc5](https://github.com/CedarLoom/cedarloom/commit/7572cc5b011e0162ce0342b479e4c95f3a2c0f29))
* **providers:** Gitea and Forgejo give a comparison's patches, a Forgejo run's page and events of older issues ([#3333](https://github.com/CedarLoom/cedarloom/issues/3333)) ([07eae44](https://github.com/CedarLoom/cedarloom/commit/07eae44d16efc0be72d5aa8db474c75535c1655f))
* **providers:** GitLab works on a host with a port and reads replaced statuses, duplicates and blockers right ([#3356](https://github.com/CedarLoom/cedarloom/issues/3356)) ([abdff4b](https://github.com/CedarLoom/cedarloom/commit/abdff4b1be2e1787e52e159da9b5f30fe56a4344))
* **providers:** Jira, Linear and Azure trackers wait out a rate limit and read a backlog in few requests ([#3467](https://github.com/CedarLoom/cedarloom/issues/3467)) ([b19bbeb](https://github.com/CedarLoom/cedarloom/commit/b19bbeb56bf7343ad06baffbbea8ae4088cf4093))
* **session:** a worker on another account runs its cedarloom commands with the watcher's plugin ([#3358](https://github.com/CedarLoom/cedarloom/issues/3358)) ([a22ce5b](https://github.com/CedarLoom/cedarloom/commit/a22ce5b041726244e5d44cf0afc420d86c396f68))
* status, health, logs and measures say what is true and useful in a terminal ([#3347](https://github.com/CedarLoom/cedarloom/issues/3347)) ([3e7c082](https://github.com/CedarLoom/cedarloom/commit/3e7c0821a4141e4c0a6e5d06cb49e7a3e462d36f))
* **tracker-linear:** read every backlog within Linear's query limit and know its duplicate state ([#3443](https://github.com/CedarLoom/cedarloom/issues/3443)) ([fdf2bb9](https://github.com/CedarLoom/cedarloom/commit/fdf2bb92f727bde6cdbf9def6b48ea3abe0fb7d7))
* **trackers:** Linear create fails instead of filing an issue without a label ([#3411](https://github.com/CedarLoom/cedarloom/issues/3411)) ([cb3f72f](https://github.com/CedarLoom/cedarloom/commit/cb3f72f6d36d22384d00d9a1b92505e2f5b0b9e2))
* **watcher:** a failed run leaves its pull request to its owner whichever reviewer finished last ([#3323](https://github.com/CedarLoom/cedarloom/issues/3323)) ([41a171b](https://github.com/CedarLoom/cedarloom/commit/41a171b1999a6ac973d8bc29771b8143d2572af4))
* **watcher:** a labelled ticket on Gitea and Forgejo builds instead of going to cl:needs-human ([#3471](https://github.com/CedarLoom/cedarloom/issues/3471)) ([285fa26](https://github.com/CedarLoom/cedarloom/commit/285fa266929043f93ac098765c152754511cfc8d))
* **watcher:** a read-only step keeps its result when a file was only rewritten, and a backlog run's proposals get filed ([#3335](https://github.com/CedarLoom/cedarloom/issues/3335)) ([9763f96](https://github.com/CedarLoom/cedarloom/commit/9763f96c4112bc2f22311feb8caa31c8d10f8209))
* **watcher:** a retry of finished work opens its pull request ([#3412](https://github.com/CedarLoom/cedarloom/issues/3412)) ([53c32bf](https://github.com/CedarLoom/cedarloom/commit/53c32bf4875c87553de04283b408402774210c8f))
* **watcher:** a review command gets no more hook trust than its worker, and a failed Orca continue keeps the old answer ([#3332](https://github.com/CedarLoom/cedarloom/issues/3332)) ([30da3ad](https://github.com/CedarLoom/cedarloom/commit/30da3adca5cd03c543fb8026763d2b73d702c6bc))
* **watcher:** a round with many open pull requests takes seconds ([#3464](https://github.com/CedarLoom/cedarloom/issues/3464)) ([7c183f9](https://github.com/CedarLoom/cedarloom/commit/7c183f9e31612dae653c97ac22e9831f6d1e48a7))
* **watcher:** an accepted plan item gets the ready label whatever form its text has ([#3392](https://github.com/CedarLoom/cedarloom/issues/3392)) ([ece0d2d](https://github.com/CedarLoom/cedarloom/commit/ece0d2d53e3debd2e817e70ae6595d6f73520fc5))
* **watcher:** keep each branch's rules 30 days, so a later read still names what changed ([#3418](https://github.com/CedarLoom/cedarloom/issues/3418)) ([1806f36](https://github.com/CedarLoom/cedarloom/commit/1806f3679830cab72ec8275196464c772134abea))
* **watcher:** name brief files of three-part repository names directly in briefs/ ([#3395](https://github.com/CedarLoom/cedarloom/issues/3395)) ([024fda0](https://github.com/CedarLoom/cedarloom/commit/024fda04cacf2228a9f61d6f2ab17b2322ec9639))
* **watcher:** pull requests on Gitea and Forgejo merge instead of ending in a failed step ([#3474](https://github.com/CedarLoom/cedarloom/issues/3474)) ([a69d47c](https://github.com/CedarLoom/cedarloom/commit/a69d47cd37ededbd59414086d3ff27dd26dc4a3a))
* **watcher:** start, stop and update leave the service of another state folder alone ([#3355](https://github.com/CedarLoom/cedarloom/issues/3355)) ([428c21b](https://github.com/CedarLoom/cedarloom/commit/428c21b11b9501cb643d4360866a7ec03c6b176f))
* **watcher:** the bottom part of a stack enters the merge queue ([#3416](https://github.com/CedarLoom/cedarloom/issues/3416)) ([9b53a2c](https://github.com/CedarLoom/cedarloom/commit/9b53a2c52abeb3c8bec4a0583cf84894c92e3f84))
* **watcher:** work that can start no longer waits for the next round ([#3341](https://github.com/CedarLoom/cedarloom/issues/3341)) ([c885997](https://github.com/CedarLoom/cedarloom/commit/c885997283657a160dcaeac81e37a8d8e867de5a))
* **watcher:** workers lose no time to hidden command limits, zsh patterns or a busy processor ([#3324](https://github.com/CedarLoom/cedarloom/issues/3324)) ([a364585](https://github.com/CedarLoom/cedarloom/commit/a36458578f8bc08521330c036f982bfc1c4f37c1))
* **watcher:** you hear of every failed run, and of an owner step again once it was settled ([#3339](https://github.com/CedarLoom/cedarloom/issues/3339)) ([1efc98c](https://github.com/CedarLoom/cedarloom/commit/1efc98cba85b013fa03d874901e5cedefdd26944))


### Performance

* **app:** read the run state only when the live log has nothing new ([#3393](https://github.com/CedarLoom/cedarloom/issues/3393)) ([b0fb98b](https://github.com/CedarLoom/cedarloom/commit/b0fb98b7ec798fa912bc11268811e3785c81700f))
* **cli:** report, score, kaizen and tickets answer in seconds with thousands of tasks ([#3462](https://github.com/CedarLoom/cedarloom/issues/3462)) ([39a3e8e](https://github.com/CedarLoom/cedarloom/commit/39a3e8ebc423c659fcbcd1e9f1e962d3fcb1774d))
* **watcher:** judge an ended run by the config already read ([#3410](https://github.com/CedarLoom/cedarloom/issues/3410)) ([6dedda8](https://github.com/CedarLoom/cedarloom/commit/6dedda89fb82ae924f8848e36467caf0aa514caf))


### Documentation

* **app:** what a changed page has to hold for its tests ([#3365](https://github.com/CedarLoom/cedarloom/issues/3365)) ([c91f302](https://github.com/CedarLoom/cedarloom/commit/c91f302136bb9cb6d5ac18942d3620a7022b90b3))
* **decisions:** each decision number names one record ([#3472](https://github.com/CedarLoom/cedarloom/issues/3472)) ([a4158f7](https://github.com/CedarLoom/cedarloom/commit/a4158f705dba31f5b1dd867cf354a0008363e366))
* say the weekly run covers Node.js 22 and the app on Windows ([#3397](https://github.com/CedarLoom/cedarloom/issues/3397)) ([9226ca0](https://github.com/CedarLoom/cedarloom/commit/9226ca053cbaac26787efca542b701bcbb9e1d4f))
* the ponytail flows name the command they need, and two pages match the parts and tabs there are ([#3348](https://github.com/CedarLoom/cedarloom/issues/3348)) ([eeaf2f1](https://github.com/CedarLoom/cedarloom/commit/eeaf2f119c2182fa3cb29177b9f47b58b64bb30d))
* the README lists every command and every agent a worker runs on ([#3469](https://github.com/CedarLoom/cedarloom/issues/3469)) ([50b8918](https://github.com/CedarLoom/cedarloom/commit/50b891824aa53f654a537d6c6193547226206e40))


### Refactoring

* only promised schemas are published, and a colab/ model candidate is no longer skipped ([#3342](https://github.com/CedarLoom/cedarloom/issues/3342)) ([caeb000](https://github.com/CedarLoom/cedarloom/commit/caeb0001e71db57550f984990030d4af1dd914b2))

## [0.68.0](https://github.com/CedarLoom/cedarloom/compare/v0.67.0...v0.68.0) (2026-12-26)


### ⚠ BREAKING CHANGES

* **flow:** the code review and the security review run at the same time, and one fix gets the findings of both ([#3229](https://github.com/CedarLoom/cedarloom/issues/3229))

### Features

* **app:** each state has one shape and word on every page, and all text is at least 12 px ([#3291](https://github.com/CedarLoom/cedarloom/issues/3291)) ([bcb1603](https://github.com/CedarLoom/cedarloom/commit/bcb16032fd11d408df1ffb5ec8d35cdfcad19488))
* **app:** the Inbox answers questions, approvals and your steps in one list, each with its proof ([#3301](https://github.com/CedarLoom/cedarloom/issues/3301)) ([a8da0a2](https://github.com/CedarLoom/cedarloom/commit/a8da0a29e3fca785a5170e8b6ffc1a5653aefb65))
* **cli:** cedarloom restart starts the watcher again without stopping its workers ([#3247](https://github.com/CedarLoom/cedarloom/issues/3247)) ([581bd18](https://github.com/CedarLoom/cedarloom/commit/581bd1898a9a372406cd53247d5e92c8de769af4))
* **cli:** setup offers each missing host rule and sets it only after your yes ([#3246](https://github.com/CedarLoom/cedarloom/issues/3246)) ([9148e86](https://github.com/CedarLoom/cedarloom/commit/9148e86a761aec7ecf4bc49f9a58425a88ff8bb1))
* **cli:** setup offers the missing rules on Azure DevOps, and a refused push tells the next worker its rule ([#3296](https://github.com/CedarLoom/cedarloom/issues/3296)) ([b0ada73](https://github.com/CedarLoom/cedarloom/commit/b0ada732e35f9c50babba04bf2c2a757092dc3c1))
* **cli:** the command uses the only agent that has the plugin, and the first commands name the next step ([#3234](https://github.com/CedarLoom/cedarloom/issues/3234)) ([c1ab47a](https://github.com/CedarLoom/cedarloom/commit/c1ab47aca8b0c00eb16e6536bd35de2bc892fcec))
* **flow:** the code review and the security review run at the same time, and one fix gets the findings of both ([#3229](https://github.com/CedarLoom/cedarloom/issues/3229)) ([131bcb3](https://github.com/CedarLoom/cedarloom/commit/131bcb38ca24041b488515e6d0f318397404fb6a))
* **guard:** the guard judges MCP tools that write files or run commands ([#3287](https://github.com/CedarLoom/cedarloom/issues/3287)) ([82280ef](https://github.com/CedarLoom/cedarloom/commit/82280ef242a283d83459d333b8540ba2f4294aef))
* **providers:** GitLab merge requests stack, and each part lands after the one below it ([#3245](https://github.com/CedarLoom/cedarloom/issues/3245)) ([69cc6d0](https://github.com/CedarLoom/cedarloom/commit/69cc6d04c37458491768c0dd211fc246f2da670c))


### Bug fixes

* **bench:** a flow run that ends escalated on open findings names the review that left them ([#3280](https://github.com/CedarLoom/cedarloom/issues/3280)) ([4a3fb8a](https://github.com/CedarLoom/cedarloom/commit/4a3fb8a47c627fe60b1bcac84efe695c3c1a998d))
* **cli:** a command whose reader closes the pipe ends quietly ([#3288](https://github.com/CedarLoom/cedarloom/issues/3288)) ([d3676a0](https://github.com/CedarLoom/cedarloom/commit/d3676a0bd62925b4d24050429bdd403f44ac8684))
* **cli:** a wrong command line and &lt;command&gt; --help show that command alone ([#3235](https://github.com/CedarLoom/cedarloom/issues/3235)) ([103f43f](https://github.com/CedarLoom/cedarloom/commit/103f43fa68bc0c009578cf0b9aea67fcce04be70))
* **cli:** an update leaves its warnings and exit status in the watcher's log, and says when no watcher runs ([#3241](https://github.com/CedarLoom/cedarloom/issues/3241)) ([cf60069](https://github.com/CedarLoom/cedarloom/commit/cf6006935950a139a63d799dd28e7e38be8689a1))
* **cli:** the help lists score --unscored and several tasks ([#3232](https://github.com/CedarLoom/cedarloom/issues/3232)) ([3358c7d](https://github.com/CedarLoom/cedarloom/commit/3358c7d871234dbe3598c42117ea92001bfb98db))
* **cswap:** one account with an unstarted 5-hour window no longer hides every account's usage ([#3300](https://github.com/CedarLoom/cedarloom/issues/3300)) ([e48637b](https://github.com/CedarLoom/cedarloom/commit/e48637b11de0ba8edeffba6db3f85504c9c23114))
* **flow:** a build keeps its end when its worker leaves an invalid shared draft ([#3309](https://github.com/CedarLoom/cedarloom/issues/3309)) ([c04f45e](https://github.com/CedarLoom/cedarloom/commit/c04f45e45c04ca61be97b7045459e4ec04d9030e))
* **guard:** a command that writes an HTML page and opens it is no longer refused ([#3282](https://github.com/CedarLoom/cedarloom/issues/3282)) ([8f126c5](https://github.com/CedarLoom/cedarloom/commit/8f126c5eebc575cc69d491db63824ffc5dd136b9))
* **guard:** a here-document is read by what the whole command does with it ([#3244](https://github.com/CedarLoom/cedarloom/issues/3244)) ([a5d19be](https://github.com/CedarLoom/cedarloom/commit/a5d19be61ad7bb583b65caeb771b6bef31521f98))
* **guard:** a logged removal, text edit or ready label says when it waits for your answer ([#3286](https://github.com/CedarLoom/cedarloom/issues/3286)) ([426267f](https://github.com/CedarLoom/cedarloom/commit/426267f38e7ff742a15d7844c7a03ded88e611aa))
* **guard:** fewer harmless commands are refused, and a refusal says how to write the command ([#3242](https://github.com/CedarLoom/cedarloom/issues/3242)) ([4f8baf3](https://github.com/CedarLoom/cedarloom/commit/4f8baf34294224755b863f4684ef6982ba263dbd))
* **guard:** guard list and guard test no longer print lifts, which was always empty ([#3283](https://github.com/CedarLoom/cedarloom/issues/3283)) ([69d93b7](https://github.com/CedarLoom/cedarloom/commit/69d93b73ab7428803ee38506a58fc8600b9602a1))
* **ponytail:** the flows' skills print the pinned skill with cedarloom ext run ([#3271](https://github.com/CedarLoom/cedarloom/issues/3271)) ([205c93d](https://github.com/CedarLoom/cedarloom/commit/205c93d23938ee6ab63a40755eff5b691cf8c3b5))
* **providers:** Gitea and Forgejo pass a live contract suite ([#3293](https://github.com/CedarLoom/cedarloom/issues/3293)) ([83c82c3](https://github.com/CedarLoom/cedarloom/commit/83c82c3d4709c7ea4635c191658efe686df549ca))
* the app and health share one state folder, and the flow schema refuses what the program refuses ([#3308](https://github.com/CedarLoom/cedarloom/issues/3308)) ([7cc10e9](https://github.com/CedarLoom/cedarloom/commit/7cc10e9858199e7b8d34f7e23abd5060bd30c3d2))
* **watcher:** a draft the watcher made more than 90 days ago stays its own, so it becomes ready again ([#3294](https://github.com/CedarLoom/cedarloom/issues/3294)) ([fb97575](https://github.com/CedarLoom/cedarloom/commit/fb975750cce4e5ef271b61c2fc3a1585fbe1a301))
* **watcher:** a stacked run opens its pull request also once the one below it merged ([#3311](https://github.com/CedarLoom/cedarloom/issues/3311)) ([1c1a455](https://github.com/CedarLoom/cedarloom/commit/1c1a45516cb9bf590832e44b8f87d7a9ac378332))
* **watcher:** an agent whose workers end without a result sends a notice and takes one ticket an hour ([#3240](https://github.com/CedarLoom/cedarloom/issues/3240)) ([86fe87f](https://github.com/CedarLoom/cedarloom/commit/86fe87fdb651e8bd103c7a977b81410b58b7f5b0))
* **watcher:** in the work mode watch the watcher leaves its own draft a draft ([#3295](https://github.com/CedarLoom/cedarloom/issues/3295)) ([45f462a](https://github.com/CedarLoom/cedarloom/commit/45f462aae220afca6f0f17b8476372024330c423))
* **watcher:** polls that fail show in status and send a notice ([#3239](https://github.com/CedarLoom/cedarloom/issues/3239)) ([5d4dd5b](https://github.com/CedarLoom/cedarloom/commit/5d4dd5b62c7d800fd6b7e61a4ac91aaa8c250c40))
* **watcher:** the watcher starts again after every end, also on a full disk and after a Node.js update ([#3238](https://github.com/CedarLoom/cedarloom/issues/3238)) ([6e1ffb2](https://github.com/CedarLoom/cedarloom/commit/6e1ffb2f867264ed98b82943f3fbdbb8caf0a6a1))


### Performance

* **app:** the overview, the owner steps and the projects wait for fewer reads ([#3281](https://github.com/CedarLoom/cedarloom/issues/3281)) ([0e68e25](https://github.com/CedarLoom/cedarloom/commit/0e68e25c245c79bb592eaac3edbb5921206c7249))


### Documentation

* **app:** the design of the app and how to read it ([#3258](https://github.com/CedarLoom/cedarloom/issues/3258)) ([72ddeab](https://github.com/CedarLoom/cedarloom/commit/72ddeabef71b98142d7dadcce3ae51c23e87342a))
* **site:** pick a flow, a risk level and an autonomy level, and see who acts ([#3299](https://github.com/CedarLoom/cedarloom/issues/3299)) ([a39ba47](https://github.com/CedarLoom/cedarloom/commit/a39ba47a9e85f92823b73d795a071c44f43d3218))
* the autonomy.actions setting is named in full, so it can be found and set ([#3285](https://github.com/CedarLoom/cedarloom/issues/3285)) ([033664a](https://github.com/CedarLoom/cedarloom/commit/033664abfa99a8ec08c970303a44025a1c47d856))
* the first steps install the command, and uninstall stops the watcher first ([#3236](https://github.com/CedarLoom/cedarloom/issues/3236)) ([b12abca](https://github.com/CedarLoom/cedarloom/commit/b12abcae289b85ee5e5ebc43d88bdd6f7007f3a1))
* the guides say what the watcher and the reviews do ([#3233](https://github.com/CedarLoom/cedarloom/issues/3233)) ([80eb6cd](https://github.com/CedarLoom/cedarloom/commit/80eb6cd810275655dfa462f95451e0647b8b0315))

## [0.67.0](https://github.com/CedarLoom/cedarloom/compare/v0.66.0...v0.67.0) (2026-12-26)


### Features

* **app:** an own guard rule is added, edited and deleted in a form ([#3207](https://github.com/CedarLoom/cedarloom/issues/3207)) ([356f398](https://github.com/CedarLoom/cedarloom/commit/356f3983ca3050db775a1f761ad88d28abfc9c93))
* **app:** no setting is a text box of JSON ([#3199](https://github.com/CedarLoom/cedarloom/issues/3199)) ([b1a0b20](https://github.com/CedarLoom/cedarloom/commit/b1a0b203b3a50f07478d1e00acd1bff618624c92))
* **app:** the Guards tab shows the rule texts and the branch rules ([#3182](https://github.com/CedarLoom/cedarloom/issues/3182)) ([c3b2dd2](https://github.com/CedarLoom/cedarloom/commit/c3b2dd203569ee110f585313ccec94e69fad3335))
* **app:** the pages of a project and an organization show the guard's rules that hold there ([#3181](https://github.com/CedarLoom/cedarloom/issues/3181)) ([7054a96](https://github.com/CedarLoom/cedarloom/commit/7054a96815465323e04d8c2fe9ce7c6fe251b1eb))
* **guard:** own rules that refuse or ask ([#3192](https://github.com/CedarLoom/cedarloom/issues/3192)) ([eef509b](https://github.com/CedarLoom/cedarloom/commit/eef509be0dec4c2689ed817082525a93bc0f5d58))
* **watcher:** each review flow step reads one small skill, or by choice runs the agent's own review command ([#3039](https://github.com/CedarLoom/cedarloom/issues/3039)) ([02f8575](https://github.com/CedarLoom/cedarloom/commit/02f857559f68ec8b2f61736f5d236344c5f09cd6))


### Bug fixes

* **app:** a file whose name holds a character of the Windows command line opens ([#3214](https://github.com/CedarLoom/cedarloom/issues/3214)) ([31072d0](https://github.com/CedarLoom/cedarloom/commit/31072d0c847e356cda845d0a2a2fc510a1e3019d))
* **app:** a new stop of the watcher shows again, and pages are fresh after a fix, a mode change or a revert ([#3215](https://github.com/CedarLoom/cedarloom/issues/3215)) ([98f202d](https://github.com/CedarLoom/cedarloom/commit/98f202d266769f4e0596dfa524211090bdfb4d25))
* **app:** an open replay takes in new decisions, and replays run one at a time ([#3204](https://github.com/CedarLoom/cedarloom/issues/3204)) ([c00fccf](https://github.com/CedarLoom/cedarloom/commit/c00fccfd6942749420a8ab6db6fdfc4090bd5f1c))
* **app:** an unsaved flow is lost only after a question, and Undo works right after a removal ([#3224](https://github.com/CedarLoom/cedarloom/issues/3224)) ([5868ef9](https://github.com/CedarLoom/cedarloom/commit/5868ef9200cf39cd94665a57fa38d1b4a3169391))
* **app:** the focus stays on the trigger card after a confirm, and a delete says so above the list ([#3226](https://github.com/CedarLoom/cedarloom/issues/3226)) ([c832eee](https://github.com/CedarLoom/cedarloom/commit/c832eee26c87d7836e9cee0f3b591a0adc62f593))
* **cli:** merge and todo judge a review bot's check as the watcher does ([#3218](https://github.com/CedarLoom/cedarloom/issues/3218)) ([0d45a6b](https://github.com/CedarLoom/cedarloom/commit/0d45a6ba71b419b00eccc3ea2723190430231eda))
* **cli:** watch remove, answer and config set name the right repository ([#3223](https://github.com/CedarLoom/cedarloom/issues/3223)) ([c51bda5](https://github.com/CedarLoom/cedarloom/commit/c51bda53ad7114263d771f62738a465af3d697b9))
* **config:** an old level name is refused with its new one, and one table shows and tests what each level does ([#3203](https://github.com/CedarLoom/cedarloom/issues/3203)) ([5e11291](https://github.com/CedarLoom/cedarloom/commit/5e11291655e703a0b8f134ad564f62585a5e0017))
* **extensions:** several workers run at the same time with a built-in extension on ([#3227](https://github.com/CedarLoom/cedarloom/issues/3227)) ([8bbb829](https://github.com/CedarLoom/cedarloom/commit/8bbb829ee7f7690f4e1aac55507416daec117478))
* **guard:** asking cedarloom for help passes, and doctor tests the hooks with a locked rule ([#3217](https://github.com/CedarLoom/cedarloom/issues/3217)) ([5a51c96](https://github.com/CedarLoom/cedarloom/commit/5a51c9695351e2e45fb6b71c17ee688eaa8b7091))
* **guard:** scripts of a command, three runners and very long calls are read ([#3206](https://github.com/CedarLoom/cedarloom/issues/3206)) ([36dead5](https://github.com/CedarLoom/cedarloom/commit/36dead5b846125f38fa0a9da1d01ae9934fad1ce))
* one shared function escapes issue texts, and second-opinion copies no Antigravity settings ([#3221](https://github.com/CedarLoom/cedarloom/issues/3221)) ([25bc9d9](https://github.com/CedarLoom/cedarloom/commit/25bc9d93dcab35f91ca0dbd21394832badde1df0))
* **skills:** backlog reads whole Jira and Gitea lists, and token-budget refuses unknown options ([#3216](https://github.com/CedarLoom/cedarloom/issues/3216)) ([8d37496](https://github.com/CedarLoom/cedarloom/commit/8d374964e5772628a43711d1aae8bf9327b5bac7))
* **watcher:** a fault of the computer holds a start and ends no ticket ([#3230](https://github.com/CedarLoom/cedarloom/issues/3230)) ([a910a1f](https://github.com/CedarLoom/cedarloom/commit/a910a1f1e41eadc4594728bbefa2f8d7f4954ea3))
* **watcher:** cl:uncapped lifts the cap of an issue whose worker stopped at it, and unread CI runs no longer start a fix at once ([#3219](https://github.com/CedarLoom/cedarloom/issues/3219)) ([57ac13e](https://github.com/CedarLoom/cedarloom/commit/57ac13ea1f48bbba89de307ad2f7a284ac7f8644))
* **watcher:** each repository is polled with the login of its own provider ([#3225](https://github.com/CedarLoom/cedarloom/issues/3225)) ([7d20f22](https://github.com/CedarLoom/cedarloom/commit/7d20f22a5e423134e1edfb8938e4ab17fc024ce8))


### Performance

* **build:** the plugin's hooks are bundled, so a guarded call loads 18 modules in place of 148 ([#3208](https://github.com/CedarLoom/cedarloom/issues/3208)) ([ae2cc46](https://github.com/CedarLoom/cedarloom/commit/ae2cc465fdbcd6719c5f564fea1f8d164a953a8f))
* **plugin:** the Copilot adapter starts Node.js once per call ([#3210](https://github.com/CedarLoom/cedarloom/issues/3210)) ([9b9cb2a](https://github.com/CedarLoom/cedarloom/commit/9b9cb2a16ac67634b57907c7f6f9d3f6c9b874f4))
* **watcher:** the first poll after a start makes 66 GitHub calls in place of 113 ([#3213](https://github.com/CedarLoom/cedarloom/issues/3213)) ([ad1bc3a](https://github.com/CedarLoom/cedarloom/commit/ad1bc3ac244adadcbb73a02786ef50eac05ef919))


### Documentation

* **contracts:** comments name files outside the folder by their path from the root ([#3220](https://github.com/CedarLoom/cedarloom/issues/3220)) ([aa2a65e](https://github.com/CedarLoom/cedarloom/commit/aa2a65e33377af145c6fc079c9479d3f6853407d))

## [0.66.0](https://github.com/CedarLoom/cedarloom/compare/v0.65.0...v0.66.0) (2026-12-25)


### ⚠ BREAKING CHANGES

* Kaizen works by itself only when switched on, within a weekly token limit ([#3075](https://github.com/CedarLoom/cedarloom/issues/3075))
* **config:** autonomy takes the place of needsHuman, levels and actions ([#3162](https://github.com/CedarLoom/cedarloom/issues/3162))
* **triggers:** the trigger analyze runs the weekly analysis, in place of monitor.analyze and scheduleHours ([#3069](https://github.com/CedarLoom/cedarloom/issues/3069))
* **watcher:** a merge follows the merge row at the task's risk ([#3137](https://github.com/CedarLoom/cedarloom/issues/3137))
* **skills:** one release and one marketplace for CedarLoom and its skills ([#3101](https://github.com/CedarLoom/cedarloom/issues/3101))
* **config:** four risk levels, low, medium, high and critical ([#3087](https://github.com/CedarLoom/cedarloom/issues/3087))
* **guard:** the owner alone changes the rule texts, and a rules file lies in the rules folder of the config folder ([#3112](https://github.com/CedarLoom/cedarloom/issues/3112))

### Features

* **app:** a guard rule can be switched off, on and reset ([#3164](https://github.com/CedarLoom/cedarloom/issues/3164)) ([0c2981b](https://github.com/CedarLoom/cedarloom/commit/0c2981b5c77cc3fdd0834f748df1490585b4c9ba))
* **app:** a Guards tab lists the rules and tests a command or a path ([#3134](https://github.com/CedarLoom/cedarloom/issues/3134)) ([76c2548](https://github.com/CedarLoom/cedarloom/commit/76c25481d83ae5b005c4a4ef2407f6997dc866d5))
* **app:** a sidebar of 12 pages in four groups, their views as tabs ([#3044](https://github.com/CedarLoom/cedarloom/issues/3044)) ([02a4485](https://github.com/CedarLoom/cedarloom/commit/02a44854b7fa040375529c6e764cd92ebf72db33))
* **app:** an open Settings page notices a change made elsewhere ([#3166](https://github.com/CedarLoom/cedarloom/issues/3166)) ([ea9b099](https://github.com/CedarLoom/cedarloom/commit/ea9b099c187e6e8db09b01a58f5afe06cee3706a))
* **app:** Bench lists its runs, with a page per run and per try ([#3058](https://github.com/CedarLoom/cedarloom/issues/3058)) ([0f76c23](https://github.com/CedarLoom/cedarloom/commit/0f76c23d68fc4d1d30a93a732a38764477153287))
* **app:** each setting shows its title, with its key as a label that copies ([#3141](https://github.com/CedarLoom/cedarloom/issues/3141)) ([4d321db](https://github.com/CedarLoom/cedarloom/commit/4d321db5d162da297968d68b3e9333a9d40f3ea7))
* **app:** Home shows the overview only, and the bell opens the Inbox page ([#3086](https://github.com/CedarLoom/cedarloom/issues/3086)) ([27e731f](https://github.com/CedarLoom/cedarloom/commit/27e731f5be128cdd4ffb7b171ebfb3f7fb1a0adb))
* **app:** maps are rows with Add, lists are tables, flows per risk are pickers ([#3132](https://github.com/CedarLoom/cedarloom/issues/3132)) ([e8effb1](https://github.com/CedarLoom/cedarloom/commit/e8effb1a12e052ddcc59aa2a63ff5a8b88e3b79c))
* **app:** off or a value, and tokens, are controls ([#3130](https://github.com/CedarLoom/cedarloom/issues/3130)) ([8e6ed5c](https://github.com/CedarLoom/cedarloom/commit/8e6ed5caec7d3b239427ac2e95db050224826a8e))
* **app:** rules move by keyboard, areas are rows and a new repository asks for its path ([#3140](https://github.com/CedarLoom/cedarloom/issues/3140)) ([72f741d](https://github.com/CedarLoom/cedarloom/commit/72f741d8bdd63c95b077ff281460d93222868b86))
* **app:** save a bench run as a file and compare files on the Bench page ([#3066](https://github.com/CedarLoom/cedarloom/issues/3066)) ([1d582a2](https://github.com/CedarLoom/cedarloom/commit/1d582a29728ad8d6bb38e0486f07f0b836a3a8ef))
* **app:** start a bench run, fill a bench and use its result in a few clicks ([#3119](https://github.com/CedarLoom/cedarloom/issues/3119)) ([8bed600](https://github.com/CedarLoom/cedarloom/commit/8bed600d29b290ccec099cd0134e525314caebd0))
* **app:** switches and choices save at once with Undo and show the value that applies ([#3118](https://github.com/CedarLoom/cedarloom/issues/3118)) ([1f208b5](https://github.com/CedarLoom/cedarloom/commit/1f208b5498e61f98ddc40ec0fd33909ebc02043b))
* **app:** the autonomy level shows what it decides, and the actions are one table ([#3175](https://github.com/CedarLoom/cedarloom/issues/3175)) ([e1899a5](https://github.com/CedarLoom/cedarloom/commit/e1899a567fb41e92904bdec7c21931dd8f076e4d))
* **app:** the Guards tab shows how often each rule refused something ([#3178](https://github.com/CedarLoom/cedarloom/issues/3178)) ([f5d17f5](https://github.com/CedarLoom/cedarloom/commit/f5d17f5322174a856df4e11f9395bacc04fccd12))
* **app:** the limits of this computer are a section of Settings ([#3176](https://github.com/CedarLoom/cedarloom/issues/3176)) ([bd58e76](https://github.com/CedarLoom/cedarloom/commit/bd58e7623f9336bb5c8a3627b003ba79fc2a4043))
* **app:** the top bar says in plain words how CedarLoom and this computer are doing ([#3043](https://github.com/CedarLoom/cedarloom/issues/3043)) ([6c755e2](https://github.com/CedarLoom/cedarloom/commit/6c755e294263cb7904c54567a6a07630d3cf7593))
* **cli:** choices --as shows what another level would have done ([#3174](https://github.com/CedarLoom/cedarloom/issues/3174)) ([6ad0818](https://github.com/CedarLoom/cedarloom/commit/6ad0818331f8c71a26e157ca65557f57f16dd7e8))
* **cli:** config show says how large each rule text is and how much room is left ([#3110](https://github.com/CedarLoom/cedarloom/issues/3110)) ([ff37875](https://github.com/CedarLoom/cedarloom/commit/ff37875ab7f3ea2ff8ce4f0de62c51cde272ebd3))
* **cli:** guard list counts the refusals of the last seven days ([#3165](https://github.com/CedarLoom/cedarloom/issues/3165)) ([996e3aa](https://github.com/CedarLoom/cedarloom/commit/996e3aac91d4c7b3473cf532ac9060c8e94858e2))
* **cli:** project --branch-rules prints the host's rules beside CedarLoom's own ([#3114](https://github.com/CedarLoom/cedarloom/issues/3114)) ([fc5cf33](https://github.com/CedarLoom/cedarloom/commit/fc5cf334b0c0d9d4c818231530b802123cc2e6ce))
* **cli:** the limits of this computer are settings ([#3131](https://github.com/CedarLoom/cedarloom/issues/3131)) ([a4abd58](https://github.com/CedarLoom/cedarloom/commit/a4abd5813765d512461e32fba414a0f1b8b97480))
* **config:** autonomy takes the place of needsHuman, levels and actions ([#3162](https://github.com/CedarLoom/cedarloom/issues/3162)) ([256d66a](https://github.com/CedarLoom/cedarloom/commit/256d66a8bf398e0f6a5d6c9c4bb28b928e841ca6))
* **config:** every setting has a plain name ([#3128](https://github.com/CedarLoom/cedarloom/issues/3128)) ([b286f96](https://github.com/CedarLoom/cedarloom/commit/b286f9648d9a84370bccca3ae3265edb3402202a))
* **config:** four risk levels, low, medium, high and critical ([#3087](https://github.com/CedarLoom/cedarloom/issues/3087)) ([9e97cd2](https://github.com/CedarLoom/cedarloom/commit/9e97cd22e7ecfd2838c782b14e97251e97216c87))
* **guard:** a built-in rule can be switched off in the config ([#3151](https://github.com/CedarLoom/cedarloom/issues/3151)) ([22c815b](https://github.com/CedarLoom/cedarloom/commit/22c815b94c95520dda4a4c290016d8765f0ce150))
* **guard:** a rule can ask or allow, and its reason can be changed ([#3172](https://github.com/CedarLoom/cedarloom/issues/3172)) ([215ddc6](https://github.com/CedarLoom/cedarloom/commit/215ddc629a36b20d55fea6419b7b0d0bf33b1e0b))
* **guard:** every rule carries examples, and guard list shows them ([#3124](https://github.com/CedarLoom/cedarloom/issues/3124)) ([18511e7](https://github.com/CedarLoom/cedarloom/commit/18511e776ca1f9769eb15280e8a29325cc589b3b))
* **guard:** guard list names the layer behind an action and each refused config file ([#3139](https://github.com/CedarLoom/cedarloom/issues/3139)) ([6b952bd](https://github.com/CedarLoom/cedarloom/commit/6b952bd0859f3820fd3689968a8985c5012f5a1e))
* **guard:** the locked file can hold rules ([#3167](https://github.com/CedarLoom/cedarloom/issues/3167)) ([8dc3ba2](https://github.com/CedarLoom/cedarloom/commit/8dc3ba204a725d11db5f16f83a4ecd1729aecb7b))
* Kaizen works by itself only when switched on, within a weekly token limit ([#3075](https://github.com/CedarLoom/cedarloom/issues/3075)) ([11c054b](https://github.com/CedarLoom/cedarloom/commit/11c054b4b2c6136f09810f932057f0ef9d8d28f2))
* **ponytail:** the flows Ponytail review and Ponytail audit, and debt cards that say what git could not read ([#3098](https://github.com/CedarLoom/cedarloom/issues/3098)) ([a548c6c](https://github.com/CedarLoom/cedarloom/commit/a548c6cdb378db939f493b17692e5781a380c7b5))
* **skills:** one release and one marketplace for CedarLoom and its skills ([#3101](https://github.com/CedarLoom/cedarloom/issues/3101)) ([b82e69c](https://github.com/CedarLoom/cedarloom/commit/b82e69c53d608193901639f913715773c951292d))
* **triggers:** the trigger analyze runs the weekly analysis, in place of monitor.analyze and scheduleHours ([#3069](https://github.com/CedarLoom/cedarloom/issues/3069)) ([471a76a](https://github.com/CedarLoom/cedarloom/commit/471a76aa03146e994ed54de9f164d84b18851f92))
* **watcher:** a merge follows the merge row at the task's risk ([#3137](https://github.com/CedarLoom/cedarloom/issues/3137)) ([b7de7f2](https://github.com/CedarLoom/cedarloom/commit/b7de7f2830d63d8b0c4ab382b03c8476569478c3))
* **watcher:** an objection makes a pull request a draft until its fix is pushed ([#3183](https://github.com/CedarLoom/cedarloom/issues/3183)) ([9b6088e](https://github.com/CedarLoom/cedarloom/commit/9b6088ede04eef5865060063f857638557c31ad4))
* **watcher:** each decision that depends on the level is recorded with its action, risk and answer ([#3143](https://github.com/CedarLoom/cedarloom/issues/3143)) ([8b0bc67](https://github.com/CedarLoom/cedarloom/commit/8b0bc678fce17ec4f6514d977800afd07ba24dbe))
* **watcher:** one owner issue per package with security alerts ([#3144](https://github.com/CedarLoom/cedarloom/issues/3144)) ([f7c7ee6](https://github.com/CedarLoom/cedarloom/commit/f7c7ee69cc08d49e64b1b8671ed97c0effb60e88))
* **watcher:** the limits of an owner and a repository follow the machine by default ([#3085](https://github.com/CedarLoom/cedarloom/issues/3085)) ([03dec12](https://github.com/CedarLoom/cedarloom/commit/03dec129c7cd4be673072411506639b65276c14d))
* **watcher:** the watcher's comments name no level ([#3126](https://github.com/CedarLoom/cedarloom/issues/3126)) ([bd671ff](https://github.com/CedarLoom/cedarloom/commit/bd671ffdafabda618a4da4498d8941a3ea7c9f9b))
* **workflow:** a fix round that grows a change past two limits asks before it goes on ([#3184](https://github.com/CedarLoom/cedarloom/issues/3184)) ([66202dc](https://github.com/CedarLoom/cedarloom/commit/66202dcc0e80563588b6c2c74e16f66beaa3950a))


### Bug fixes

* **antigravity:** the plugin's agents name a model tier Antigravity loads ([#3138](https://github.com/CedarLoom/cedarloom/issues/3138)) ([af8f6f7](https://github.com/CedarLoom/cedarloom/commit/af8f6f78196a0adf132dce04eb4d5783347c55c2))
* **app:** a global Git filter no longer hides a clone's state, and project reads are shared ([#3145](https://github.com/CedarLoom/cedarloom/issues/3145)) ([a8868d4](https://github.com/CedarLoom/cedarloom/commit/a8868d49ac4b5b31522c34b2e85fe0598e2e1814))
* **app:** a session cannot change the owner's settings through the app ([#3179](https://github.com/CedarLoom/cedarloom/issues/3179)) ([8dcd8f6](https://github.com/CedarLoom/cedarloom/commit/8dcd8f609a2403662cf909f29ac5bb8d23c3d671))
* **app:** short lists, the trigger form's models, and settings that say what applies ([#3077](https://github.com/CedarLoom/cedarloom/issues/3077)) ([e9af2e9](https://github.com/CedarLoom/cedarloom/commit/e9af2e9857e75d495e2e29d145700fc998ff07c5))
* **app:** the API description says what the event streams send ([#3196](https://github.com/CedarLoom/cedarloom/issues/3196)) ([552ea79](https://github.com/CedarLoom/cedarloom/commit/552ea793cc895ba8efab918858a803421cbeed35))
* **app:** the API document names what a bench comparison refuses, and the keyboard save test waits for its button ([#3133](https://github.com/CedarLoom/cedarloom/issues/3133)) ([e71c6db](https://github.com/CedarLoom/cedarloom/commit/e71c6dbc999774ca780aa40015a208cd32182621))
* **app:** the Inbox counts a waiting pull request once, and the Board shows one that waits for CI in review ([#3108](https://github.com/CedarLoom/cedarloom/issues/3108)) ([46fde12](https://github.com/CedarLoom/cedarloom/commit/46fde127ea0e71101b732ecaa135b39d9e903864))
* **bench:** a file exported by CedarLoom 0.64 or 0.65 opens ([#3129](https://github.com/CedarLoom/cedarloom/issues/3129)) ([87e36ac](https://github.com/CedarLoom/cedarloom/commit/87e36acec8f661df1edab7626a1403abffa8a767))
* **bench:** a flow run that ends escalated says so, and its end stays in the run's own state ([#3197](https://github.com/CedarLoom/cedarloom/issues/3197)) ([02bdd70](https://github.com/CedarLoom/cedarloom/commit/02bdd704763b5c05daf3579c0097fcdd0785601c))
* **cli:** answer posts nothing in a worker, and doctor names a required check bound to no app ([#3103](https://github.com/CedarLoom/cedarloom/issues/3103)) ([60331f3](https://github.com/CedarLoom/cedarloom/commit/60331f311b7c332343ddc0126e0672dd87075c9a))
* **extensions:** the unchanged check of an approved extension compares all of a file's stat data, whatever the folder's git config ([#3104](https://github.com/CedarLoom/cedarloom/issues/3104)) ([23eadea](https://github.com/CedarLoom/cedarloom/commit/23eadeacc2bd43636dc8b3eed9c4c61068ae5a59))
* **flow:** a run counts by its start, the host and the watcher's own record ([#3074](https://github.com/CedarLoom/cedarloom/issues/3074)) ([0ad739a](https://github.com/CedarLoom/cedarloom/commit/0ad739a943cbae29f37415edea0bc63e0cf5e6d7))
* **guard:** a call that names no command and no file is refused, noglob and the GNU wrapper names are read, and the watcher's caps are an owner file ([#3100](https://github.com/CedarLoom/cedarloom/issues/3100)) ([8525a92](https://github.com/CedarLoom/cedarloom/commit/8525a925e81d568f386c39f55979ce9bd7616700))
* **guard:** a config key, scope or command that xargs, find -exec or parallel fills in counts as a guard setting ([#3160](https://github.com/CedarLoom/cedarloom/issues/3160)) ([d2590cf](https://github.com/CedarLoom/cedarloom/commit/d2590cfd31dc94ee970c547a125728eb98a9a863))
* **guard:** a removal that names the config folder is refused, and queueing an issue follows actions.ready ([#3125](https://github.com/CedarLoom/cedarloom/issues/3125)) ([b437a03](https://github.com/CedarLoom/cedarloom/commit/b437a038ffdf13feaf82ee8346e8e6137ed25354))
* **guard:** a session cannot remove a watch entry, which may hold what asks the owner ([#3155](https://github.com/CedarLoom/cedarloom/issues/3155)) ([09bb9c7](https://github.com/CedarLoom/cedarloom/commit/09bb9c73da397e0eed110067daa838757cb3fe56))
* **guard:** a session plans a setup and cannot apply it; the project scope never writes the user config ([#3171](https://github.com/CedarLoom/cedarloom/issues/3171)) ([1b0631b](https://github.com/CedarLoom/cedarloom/commit/1b0631bb2fc49f4c8df011d1e968ea611628abed))
* **guard:** only the locked settings loosen a guard with a lock ([#3173](https://github.com/CedarLoom/cedarloom/issues/3173)) ([decf0bd](https://github.com/CedarLoom/cedarloom/commit/decf0bd8c7ba210ec8d251fcc5add08ef4d6385f))
* **guard:** reads in a watcher worktree pass beside the word extensions ([#3153](https://github.com/CedarLoom/cedarloom/issues/3153)) ([463b748](https://github.com/CedarLoom/cedarloom/commit/463b748a0a1fedfc244fccbf142352fa13e6499b))
* **guard:** the owner alone changes the rule texts, and a rules file lies in the rules folder of the config folder ([#3112](https://github.com/CedarLoom/cedarloom/issues/3112)) ([ae732be](https://github.com/CedarLoom/cedarloom/commit/ae732be567126a8cd168e26233735fbe8d9f0750))
* **guard:** the stored text of a proposal is checked as that of a new issue ([#3190](https://github.com/CedarLoom/cedarloom/issues/3190)) ([f651416](https://github.com/CedarLoom/cedarloom/commit/f651416f4d136cf197042f9d0a19beabaec9c1fc))
* **guard:** the text of a new issue is checked as that of an edited one ([#3188](https://github.com/CedarLoom/cedarloom/issues/3188)) ([a70bed7](https://github.com/CedarLoom/cedarloom/commit/a70bed725066dcc61a867b2ebd9cc60f5bde2fb4))
* improve read, GitHub branch names and held accounts each meet a case they missed ([#3148](https://github.com/CedarLoom/cedarloom/issues/3148)) ([404ac51](https://github.com/CedarLoom/cedarloom/commit/404ac513b8ced92b8f29e5b606e3a253e22ccd5c))
* **providers:** a GitLab tier without approval rules leaves none unread ([#3123](https://github.com/CedarLoom/cedarloom/issues/3123)) ([a970eb7](https://github.com/CedarLoom/cedarloom/commit/a970eb700d6e5b7cba21a9fa8fb9ebde010b3bef))
* **providers:** name an unread GitLab approval read, pass a skipped Gitea status, mark bypassable rules ([#3121](https://github.com/CedarLoom/cedarloom/issues/3121)) ([7d4b4be](https://github.com/CedarLoom/cedarloom/commit/7d4b4be14274798e6c491a5c9d5493e4ec13d4e1))
* **session:** a Claude Code worker keeps the dependencies of the installed CedarLoom on ([#3149](https://github.com/CedarLoom/cedarloom/issues/3149)) ([5fc3765](https://github.com/CedarLoom/cedarloom/commit/5fc37657cb5b89d42244546faa9dc7bf5759154e))
* **shared:** redaction keeps words and paths after token, basic and bearer ([#3146](https://github.com/CedarLoom/cedarloom/issues/3146)) ([0440252](https://github.com/CedarLoom/cedarloom/commit/0440252078d6365d7ada1091538bc022ad5516e4))
* **watcher:** a change request is answered only by a worker that got its text ([#3105](https://github.com/CedarLoom/cedarloom/issues/3105)) ([701afde](https://github.com/CedarLoom/cedarloom/commit/701afdee6fb957979aa9b0a22b10bed8a1c0b17d))
* **watcher:** a reply's hold goes only once its worker has started ([#3194](https://github.com/CedarLoom/cedarloom/issues/3194)) ([935e328](https://github.com/CedarLoom/cedarloom/commit/935e3284b67cca9cd3e59e6ccd973bba46c7bb22))
* **watcher:** a run that cannot go on, or was cut off or cancelled, reaches its owner ([#3116](https://github.com/CedarLoom/cedarloom/issues/3116)) ([7cc016a](https://github.com/CedarLoom/cedarloom/commit/7cc016aa2614ba05acac40855175fea446e74e48))
* **watcher:** a run that ends keeps its workers' last commits before its worktree goes ([#3154](https://github.com/CedarLoom/cedarloom/issues/3154)) ([cc35102](https://github.com/CedarLoom/cedarloom/commit/cc351022c3d1c9febf4574cede99596d9f0d557b))
* **watcher:** a sleeping Mac stops no worker, and the cleanup forgets only its own worktrees ([#3106](https://github.com/CedarLoom/cedarloom/issues/3106)) ([bf44326](https://github.com/CedarLoom/cedarloom/commit/bf443268e78e6e492968768ddbfb97722afa5d2c))
* **watcher:** an agent's post and the title of its pull request show a secret of a recognizable shape as [redacted] ([#3102](https://github.com/CedarLoom/cedarloom/issues/3102)) ([0fb4558](https://github.com/CedarLoom/cedarloom/commit/0fb4558a5dd08cab803b9f10bf51c0d7c718bc6a))
* **watcher:** an ended run keeps unlanded hand-off commits and the tip of a rebase under way ([#3161](https://github.com/CedarLoom/cedarloom/issues/3161)) ([4278c3a](https://github.com/CedarLoom/cedarloom/commit/4278c3afff1842b1c3156e5fd4c0c9205cb9a7e0))
* **watcher:** flow steps and chains that cannot go on end or go to you ([#3107](https://github.com/CedarLoom/cedarloom/issues/3107)) ([f000f7e](https://github.com/CedarLoom/cedarloom/commit/f000f7e534d3950a5b68cbc4f2bcb7dccf6c931b))
* **watcher:** issue texts on GitLab are escaped as merge request texts are ([#3193](https://github.com/CedarLoom/cedarloom/issues/3193)) ([7cf5ebf](https://github.com/CedarLoom/cedarloom/commit/7cf5ebf474a069edcd9044357eb24a0bb6dfa721))
* **watcher:** the cleanup skips a file that goes while it measures a folder ([#3189](https://github.com/CedarLoom/cedarloom/issues/3189)) ([7885f60](https://github.com/CedarLoom/cedarloom/commit/7885f6007cffb53b1ec172660695a6c3d340cfa5))
* **watcher:** the retry of a failed run goes on from what the run committed ([#3113](https://github.com/CedarLoom/cedarloom/issues/3113)) ([9e21bb5](https://github.com/CedarLoom/cedarloom/commit/9e21bb5d1b58b407875f82f8eb8dfa5d87b6250a))
* **workflow:** the local check runs no whole suites, and one that fails for no fault of the change loses no build ([#3109](https://github.com/CedarLoom/cedarloom/issues/3109)) ([991ef1c](https://github.com/CedarLoom/cedarloom/commit/991ef1c1b77b95cdaf8cd444f88a1e35ab43a143))


### Performance

* **app:** its slow requests leave out what their page does not show ([#3169](https://github.com/CedarLoom/cedarloom/issues/3169)) ([a874ffe](https://github.com/CedarLoom/cedarloom/commit/a874ffeacd1a640cfe2259a195d9158f1b7b3cea))


### Documentation

* refusals, hints and most pages name autonomy and its rows by their new keys ([#3177](https://github.com/CedarLoom/cedarloom/issues/3177)) ([9cff16c](https://github.com/CedarLoom/cedarloom/commit/9cff16ce32b023ea9479bfb14806c2f1e5c8dbf3))
* the workflow, linter and disk floor texts say what holds ([#3147](https://github.com/CedarLoom/cedarloom/issues/3147)) ([2ba7dbd](https://github.com/CedarLoom/cedarloom/commit/2ba7dbd37a69aade716e8475122ef11c6c6b442e))
* three refusals and the monitor pages name autonomy and its rows by their new keys ([#3186](https://github.com/CedarLoom/cedarloom/issues/3186)) ([bf21d9d](https://github.com/CedarLoom/cedarloom/commit/bf21d9db0d1e70615d938943d36c87295dff4aec))

## [0.65.0](https://github.com/CedarLoom/cedarloom/compare/v0.64.0...v0.65.0) (2026-12-24)


### Features

* **app:** a task's runs show the rounds of a review loop, and the flow editor sets them ([#3067](https://github.com/CedarLoom/cedarloom/issues/3067)) ([3d5e354](https://github.com/CedarLoom/cedarloom/commit/3d5e354092cb6a46fff57ca05936008696dbd273))
* **app:** Kaizen starts with four things to do, each with its count, cost and results ([#3073](https://github.com/CedarLoom/cedarloom/issues/3073)) ([a44740f](https://github.com/CedarLoom/cedarloom/commit/a44740f8828917729e570358e9c0977e0a980787))
* **app:** Settings has the tab Display in place of Shortcuts ([#3047](https://github.com/CedarLoom/cedarloom/issues/3047)) ([b2ea23e](https://github.com/CedarLoom/cedarloom/commit/b2ea23eb10dc79aceb09c191309d83816a58544e))
* **app:** the pull requests that need you come from the watcher's store ([#3076](https://github.com/CedarLoom/cedarloom/issues/3076)) ([a9835f8](https://github.com/CedarLoom/cedarloom/commit/a9835f800ae2e1d5d52546bfca6c9f89a0c906e6))
* **watcher:** a flow template can review and fix in rounds until a review finds nothing ([#3064](https://github.com/CedarLoom/cedarloom/issues/3064)) ([909612b](https://github.com/CedarLoom/cedarloom/commit/909612b81fdccc5c91c83a4d5c680eb69f4e6ea0))


### Bug fixes

* **app:** the work mode menu opens on the current mode, so a quick Enter never switches a repository off ([#3091](https://github.com/CedarLoom/cedarloom/issues/3091)) ([f535e91](https://github.com/CedarLoom/cedarloom/commit/f535e91fa2a4a543f85696b47ceeb7961a6e65c3))
* **cli:** doctor reads the security alerts, time limits hold, and lists and counts say what they leave out ([#3081](https://github.com/CedarLoom/cedarloom/issues/3081)) ([eeae76d](https://github.com/CedarLoom/cedarloom/commit/eeae76d19a5c0711f68632e13cda71ebefa8e298))
* **cli:** doctor works again from the npm package ([#3082](https://github.com/CedarLoom/cedarloom/issues/3082)) ([a5ac50b](https://github.com/CedarLoom/cedarloom/commit/a5ac50b095ab58b7e5576b61965600103c6d91cd))
* **watcher:** a missing required check waits while CI of its head still runs ([#3090](https://github.com/CedarLoom/cedarloom/issues/3090)) ([9d4c4a5](https://github.com/CedarLoom/cedarloom/commit/9d4c4a5aa5678ac6b86bdfb1e6a0147783aaa0bd))
* **watcher:** a run whose branch moved on ends with a reason of its own ([#3079](https://github.com/CedarLoom/cedarloom/issues/3079)) ([b236d20](https://github.com/CedarLoom/cedarloom/commit/b236d206f8a230d1b32fbab0c7f29ae783e7b66e))
* **watcher:** a taken job ends with its pull request, a paused follow-up with its moved branch ([#3088](https://github.com/CedarLoom/cedarloom/issues/3088)) ([ee53123](https://github.com/CedarLoom/cedarloom/commit/ee5312309418b45a227ed0eebe289a6ba1a206a6))
* **watcher:** stop ends a busy watcher quickly, and start replaces an old one ([#3084](https://github.com/CedarLoom/cedarloom/issues/3084)) ([8aa40c2](https://github.com/CedarLoom/cedarloom/commit/8aa40c22c80dd5bfd07338898c45df76fffbba12))


### Performance

* **cli:** doctor and status read side by side ([#3078](https://github.com/CedarLoom/cedarloom/issues/3078)) ([5bcf86a](https://github.com/CedarLoom/cedarloom/commit/5bcf86adfbe55af9d43d30ca975ee5a9c2dd43f9))

## [0.64.0](https://github.com/CedarLoom/cedarloom/compare/v0.63.0...v0.64.0) (2026-12-24)


### ⚠ BREAKING CHANGES

* **bench:** a bench runs only by hand ([#3037](https://github.com/CedarLoom/cedarloom/issues/3037))
* **app:** the work mode is set in the app and is fix until you choose build ([#3003](https://github.com/CedarLoom/cedarloom/issues/3003))
* **watcher:** one work mode per project ([#3002](https://github.com/CedarLoom/cedarloom/issues/3002))
* **triggers:** the care of open pull requests is a shipped trigger, and by default it only fixes ([#2986](https://github.com/CedarLoom/cedarloom/issues/2986))
* **review:** a verdict records each finding as data ([#2976](https://github.com/CedarLoom/cedarloom/issues/2976))
* **extensions:** cswap and ponytail ship with CedarLoom, trusted and switched on in Settings ([#2983](https://github.com/CedarLoom/cedarloom/issues/2983))
* **notify:** a notice carries its kind and link, and can be tested ([#2975](https://github.com/CedarLoom/cedarloom/issues/2975))
* **watcher:** a comment counts only when everyone who edited it is trusted ([#2938](https://github.com/CedarLoom/cedarloom/issues/2938))
* **watcher,config:** red-main and alerts are triggers, and every shipped trigger takes a flow per scope ([#2915](https://github.com/CedarLoom/cedarloom/issues/2915))

### Features

* **app:** a flow chain has its own page and editor ([#2995](https://github.com/CedarLoom/cedarloom/issues/2995)) ([ed30fb3](https://github.com/CedarLoom/cedarloom/commit/ed30fb3e39d596649867c49c0f25ea87f45cd1d8))
* **app:** a page shows its last answer or its local rows at once ([#3006](https://github.com/CedarLoom/cedarloom/issues/3006)) ([8569e71](https://github.com/CedarLoom/cedarloom/commit/8569e71069f8eeab5c3a2520443a3fd046398ea7))
* **app:** a Pull requests view and a page per pull request ([#2984](https://github.com/CedarLoom/cedarloom/issues/2984)) ([771f7e8](https://github.com/CedarLoom/cedarloom/commit/771f7e8cab24fa80bfbd8ed281b7f0d8a20303ab))
* **app:** cost per plugin, skill and model, and each trigger's state and flow per scope ([#2973](https://github.com/CedarLoom/cedarloom/issues/2973)) ([0e6a1bc](https://github.com/CedarLoom/cedarloom/commit/0e6a1bc654a450e5eb2e3b80b2220aed06bbf227))
* **app:** the first tab of Cost shows what a merged pull request costs ([#3034](https://github.com/CedarLoom/cedarloom/issues/3034)) ([eb5dd14](https://github.com/CedarLoom/cedarloom/commit/eb5dd141d531b3c142024fcf4e8348e14a9ea8e0))
* **app:** the flow page opens with an overview, and parallel steps open and can be edited ([#3048](https://github.com/CedarLoom/cedarloom/issues/3048)) ([93fd583](https://github.com/CedarLoom/cedarloom/commit/93fd583e77b12ea33a4422764d47e75eed8448e3))
* **app:** the flow page shows stages, and no line crosses a card ([#3038](https://github.com/CedarLoom/cedarloom/issues/3038)) ([5760f17](https://github.com/CedarLoom/cedarloom/commit/5760f17e499c88549a6ce8d575a1db8388a86753))
* **app:** the work mode is set in the app and is fix until you choose build ([#3003](https://github.com/CedarLoom/cedarloom/issues/3003)) ([7c02b72](https://github.com/CedarLoom/cedarloom/commit/7c02b726368ead65a78c7272795c3b423bba0a3d))
* **bench:** compare any setting, each try in its own folders ([#3051](https://github.com/CedarLoom/cedarloom/issues/3051)) ([cf48b19](https://github.com/CedarLoom/cedarloom/commit/cf48b1900df6cf36ff79cd044466d0b6fc1f3048))
* **bench:** each run and try reads in full, scored by its tests and a judge ([#3053](https://github.com/CedarLoom/cedarloom/issues/3053)) ([15c448c](https://github.com/CedarLoom/cedarloom/commit/15c448c59efd7106171bdc47e65910214951bc68))
* **cli:** task and pr show one task and one pull request, and pr lists the open ones ([#2981](https://github.com/CedarLoom/cedarloom/issues/2981)) ([24d60e6](https://github.com/CedarLoom/cedarloom/commit/24d60e6fe4d787b2007d39d3a5003d0e22f09f80))
* **doctor:** show where a host rule CedarLoom relies on is missing ([#2985](https://github.com/CedarLoom/cedarloom/issues/2985)) ([15baf52](https://github.com/CedarLoom/cedarloom/commit/15baf520b0bd7629dffab6f7b59489cec7639fe4))
* **extensions:** cswap and ponytail ship with CedarLoom, trusted and switched on in Settings ([#2983](https://github.com/CedarLoom/cedarloom/issues/2983)) ([cf82939](https://github.com/CedarLoom/cedarloom/commit/cf82939f5afab63e2cb4a288d77f5996630ed484))
* **extensions:** ext approve shows what an extension loads, and an update waits beside the approved version ([#3004](https://github.com/CedarLoom/cedarloom/issues/3004)) ([b36def7](https://github.com/CedarLoom/cedarloom/commit/b36def7e8e0c26ce237679c3e88f472c053032bd))
* **guard:** agents set no PATH in Claude Code's settings and leave zsh's start file alone ([#2967](https://github.com/CedarLoom/cedarloom/issues/2967)) ([7419af6](https://github.com/CedarLoom/cedarloom/commit/7419af6003a80bbb00b6cc8ae2bb0f3a6fc58b85))
* **guard:** lock the guard's own switches, by rule and by an administrator ([#2929](https://github.com/CedarLoom/cedarloom/issues/2929)) ([e3db44f](https://github.com/CedarLoom/cedarloom/commit/e3db44ff4547e83471e9e5d4253607c3f937c4c2))
* **monitor:** opt-in OpenTelemetry capture of Claude Code and Codex workers through a collector on this machine ([#2951](https://github.com/CedarLoom/cedarloom/issues/2951)) ([3e59d31](https://github.com/CedarLoom/cedarloom/commit/3e59d317a5d01636ccf59773affcfb221de3f5f5))
* **monitor:** show how many more agents fit and what limits them ([#2966](https://github.com/CedarLoom/cedarloom/issues/2966)) ([974b0ec](https://github.com/CedarLoom/cedarloom/commit/974b0ec849a17206219982f11d80770c89d9fa08))
* **notify:** a notice carries its kind and link, and can be tested ([#2975](https://github.com/CedarLoom/cedarloom/issues/2975)) ([ec0958f](https://github.com/CedarLoom/cedarloom/commit/ec0958fe20a18e57b54d1100ab8340966686dcff))
* **providers:** screenshots reach pull requests on GitLab, Gitea, Forgejo and Azure DevOps ([#3054](https://github.com/CedarLoom/cedarloom/issues/3054)) ([0d8f4c7](https://github.com/CedarLoom/cedarloom/commit/0d8f4c73a7efb8a1527ae37018ecdd18c58b3d28))
* **review:** a verdict records each finding as data ([#2976](https://github.com/CedarLoom/cedarloom/issues/2976)) ([7826bf5](https://github.com/CedarLoom/cedarloom/commit/7826bf593cbccc73759947a7a558542dedaa2ea3))
* **site:** the Products menu shows the main products only ([#3041](https://github.com/CedarLoom/cedarloom/issues/3041)) ([36199de](https://github.com/CedarLoom/cedarloom/commit/36199deac80b395677967eaa0ee6ed1ac2718f95))
* **triggers:** a trigger can run one skill or one instruction ([#3036](https://github.com/CedarLoom/cedarloom/issues/3036)) ([6d54853](https://github.com/CedarLoom/cedarloom/commit/6d54853112311a367478ea6a7db07106f83f29d7))
* **triggers:** the care of open pull requests is a shipped trigger, and by default it only fixes ([#2986](https://github.com/CedarLoom/cedarloom/issues/2986)) ([79b5be6](https://github.com/CedarLoom/cedarloom/commit/79b5be6b9132eeeb026377f90ef97470f7887701))
* **watcher,config:** an alert's own fix run starts only where Dependabot brings no fix ([#2931](https://github.com/CedarLoom/cedarloom/issues/2931)) ([59b9389](https://github.com/CedarLoom/cedarloom/commit/59b93892703b6bfa4394949aacc404f433b5a6c4))
* **watcher,config:** red-main and alerts are triggers, and every shipped trigger takes a flow per scope ([#2915](https://github.com/CedarLoom/cedarloom/issues/2915)) ([9f09fa2](https://github.com/CedarLoom/cedarloom/commit/9f09fa23131a7bbb2b93c7dfc1efc9ee5e17996a))
* **watcher:** a pull request carries its screenshots, and an unmet or unchecked item holds the merge ([#3005](https://github.com/CedarLoom/cedarloom/issues/3005)) ([1f64c90](https://github.com/CedarLoom/cedarloom/commit/1f64c908d49b62014b112c44ef541606ff78ad9f))
* **watcher:** a ready ticket without a risk label is triaged before the flow is picked ([#2977](https://github.com/CedarLoom/cedarloom/issues/2977)) ([def29ad](https://github.com/CedarLoom/cedarloom/commit/def29ad0da4336b90dc3ed5a17a6946294150f70))
* **watcher:** host branch rules are checked before the merge, and broken ones start a fix or go to the owner ([#2926](https://github.com/CedarLoom/cedarloom/issues/2926)) ([8e9911e](https://github.com/CedarLoom/cedarloom/commit/8e9911e893acb2594bd4b8535f0e1611fe9e785c))
* **watcher:** one work mode per project ([#3002](https://github.com/CedarLoom/cedarloom/issues/3002)) ([9ab9407](https://github.com/CedarLoom/cedarloom/commit/9ab94079c138e96111f7ccb37a0c18a3640b83ff))
* **watcher:** one worker may start on a busy computer when none runs ([#3042](https://github.com/CedarLoom/cedarloom/issues/3042)) ([c6f54fa](https://github.com/CedarLoom/cedarloom/commit/c6f54fa7b6761eb1e9c7f6fcf1efc5228fc4d137))
* **watcher:** status and doctor show the disk leftovers use, and clean moves unused state folders to the salvage ([#2909](https://github.com/CedarLoom/cedarloom/issues/2909)) ([6bd2d8a](https://github.com/CedarLoom/cedarloom/commit/6bd2d8a74b349aa24567ac4bce37e02045b64d20))


### Bug fixes

* **app:** the Inbox keeps its filters beside its list and names each problem ([#3000](https://github.com/CedarLoom/cedarloom/issues/3000)) ([532a47a](https://github.com/CedarLoom/cedarloom/commit/532a47a79a91b828589ddc2e333ff791ad008cab))
* **cli:** update names the hook trust Codex needs again after it changed the plugin ([#2971](https://github.com/CedarLoom/cedarloom/issues/2971)) ([a47545d](https://github.com/CedarLoom/cedarloom/commit/a47545dc04e8a76502be9a416af4781770b86942))
* **guard:** a branch push in a longer command line passes where it would pass alone ([#2952](https://github.com/CedarLoom/cedarloom/issues/2952)) ([413d55a](https://github.com/CedarLoom/cedarloom/commit/413d55ac1d6d93e532ce77c6d825d158749b0bea))
* **guard:** a command is judged in the folder an option starts it in ([#3001](https://github.com/CedarLoom/cedarloom/issues/3001)) ([771f52f](https://github.com/CedarLoom/cedarloom/commit/771f52f6447326689aa9e2c0aff2cc944155d945))
* **guard:** a direct run of an extension's file needs ext run ([#2933](https://github.com/CedarLoom/cedarloom/issues/2933)) ([13e3b3d](https://github.com/CedarLoom/cedarloom/commit/13e3b3dacdab30bf3502f9dadfbe8b0f65071cd6))
* **health:** the Inbox reports a failure only when something failed ([#3046](https://github.com/CedarLoom/cedarloom/issues/3046)) ([0852966](https://github.com/CedarLoom/cedarloom/commit/0852966a3dd2381c068c58192b5c699d920c02cf))
* **monitor:** health raises an alarm only for something a person can act on ([#2964](https://github.com/CedarLoom/cedarloom/issues/2964)) ([19fb789](https://github.com/CedarLoom/cedarloom/commit/19fb789499714a8b29c810dbe5ef6eb900928ec4))
* **monitor:** scores, rework and usage readings say what is true ([#3035](https://github.com/CedarLoom/cedarloom/issues/3035)) ([aa786ca](https://github.com/CedarLoom/cedarloom/commit/aa786ca94e1bf71e6bb28d48c24a5de4937d13f7))
* **plugin:** ext approve takes the commit to approve, one order of Codex's plugin cache, and usage codes ([#2957](https://github.com/CedarLoom/cedarloom/issues/2957)) ([afbe637](https://github.com/CedarLoom/cedarloom/commit/afbe637122d77588c10f14539bee2454a492f1d2))
* setup keeps a mode saved meanwhile, and update names repositories that no longer build ([#3061](https://github.com/CedarLoom/cedarloom/issues/3061)) ([5194024](https://github.com/CedarLoom/cedarloom/commit/5194024e1880d6723969df94006571456dea6b49))
* **setup:** a repository it cannot read gets no missing-ruleset warning ([#2969](https://github.com/CedarLoom/cedarloom/issues/2969)) ([ebe8743](https://github.com/CedarLoom/cedarloom/commit/ebe87434cb571080817dd7cef707459d952728e3))
* small leftovers of the CLI, the app, the watcher and the hooks ([#3012](https://github.com/CedarLoom/cedarloom/issues/3012)) ([cfdc577](https://github.com/CedarLoom/cedarloom/commit/cfdc577fc405bfef5f8e2f37b63bdf465d06eb64))
* **watcher:** a comment counts only when everyone who edited it is trusted ([#2938](https://github.com/CedarLoom/cedarloom/issues/2938)) ([3745e4c](https://github.com/CedarLoom/cedarloom/commit/3745e4cd2ec5d1495675b385eff2a182de44f09f))
* **watcher:** a flow without a sandbox gets through the gates the forge decides ([#3049](https://github.com/CedarLoom/cedarloom/issues/3049)) ([e205e04](https://github.com/CedarLoom/cedarloom/commit/e205e04465d70ee757a4e7c56d3e3a591acdb5d4))
* **watcher:** remote git calls leave no ssh, the disk is measured beside the poll, no profile path in the log ([#2982](https://github.com/CedarLoom/cedarloom/issues/2982)) ([4d4113a](https://github.com/CedarLoom/cedarloom/commit/4d4113a0fcd9148be984156cc187c17430f457a1))


### Performance

* **app:** slow pages share one read of the same data, and the commands behind them wait less ([#2965](https://github.com/CedarLoom/cedarloom/issues/2965)) ([743c3cd](https://github.com/CedarLoom/cedarloom/commit/743c3cd7d651fd6f95f8f757a9213970375d3fd4))
* **cli:** measures counts the changed lines of each merge once ([#3063](https://github.com/CedarLoom/cedarloom/issues/3063)) ([b1917dc](https://github.com/CedarLoom/cedarloom/commit/b1917dc37469a6b01a30cbf1a8dcf3cf48a94287))
* **guard:** a line with many pushes reads its folders and settings once ([#2927](https://github.com/CedarLoom/cedarloom/issues/2927)) ([4aa1a84](https://github.com/CedarLoom/cedarloom/commit/4aa1a84a99ea1c132868895d39a3bb9e4e1b38b7))
* **watcher:** a round does not clean up again the finished jobs it kept ([#3045](https://github.com/CedarLoom/cedarloom/issues/3045)) ([71645ed](https://github.com/CedarLoom/cedarloom/commit/71645edc057438427654c0028ea2f9426194605e))
* **watcher:** status waits for no processor sample it does not show ([#2993](https://github.com/CedarLoom/cedarloom/issues/2993)) ([f3a0315](https://github.com/CedarLoom/cedarloom/commit/f3a03159f9ee870f522bdc74e5abbdbd11afa564))
* **watcher:** the poll reads four repositories at once, and decides one after the other ([#3056](https://github.com/CedarLoom/cedarloom/issues/3056)) ([27134d7](https://github.com/CedarLoom/cedarloom/commit/27134d7ad124f4af19f4e38332fac2f85ac068e7))


### Documentation

* a leaner AGENTS.md ([#2963](https://github.com/CedarLoom/cedarloom/issues/2963)) ([91943b8](https://github.com/CedarLoom/cedarloom/commit/91943b809a9daa00865e32d90bbdf3b1a9753403))
* **extensions:** a guide from the first extension to every hook, with a small example ([#2988](https://github.com/CedarLoom/cedarloom/issues/2988)) ([2d01731](https://github.com/CedarLoom/cedarloom/commit/2d01731e722557b538d47d1db1c9deecd9401f95))


### Refactoring

* **bench:** a bench runs only by hand ([#3037](https://github.com/CedarLoom/cedarloom/issues/3037)) ([053e95a](https://github.com/CedarLoom/cedarloom/commit/053e95a151354fcb892fab5ab239d65d840dd71a))

## [0.63.0](https://github.com/CedarLoom/cedarloom/compare/v0.62.0...v0.63.0) (2026-12-23)


### ⚠ BREAKING CHANGES

* **cli:** the tasks contract allows a finished task without a score, and every todo step has a command or a page ([#2939](https://github.com/CedarLoom/cedarloom/issues/2939))
* **cli:** doctor checks CedarLoom only, and the setup skill advises on skills and memory ([#2920](https://github.com/CedarLoom/cedarloom/issues/2920))
* **watcher:** issue editors are checked on every tracker ([#2923](https://github.com/CedarLoom/cedarloom/issues/2923))
* **plugin:** require cedarloom-skills ~0.10.0 ([#2921](https://github.com/CedarLoom/cedarloom/issues/2921))
* **cli:** failed --json commands print error codes, and the contract covers only promised documents ([#2916](https://github.com/CedarLoom/cedarloom/issues/2916))
* **watcher:** a triage run labels the open tickets that lack a risk or priority label ([#2914](https://github.com/CedarLoom/cedarloom/issues/2914))
* **flow:** the Implement flow reads a ticket's labels, and triages or refines it first where they say so ([#2864](https://github.com/CedarLoom/cedarloom/issues/2864))
* **monitor:** each run records its setup, flow step and cause, and the skills script is the one mishap writer ([#2867](https://github.com/CedarLoom/cedarloom/issues/2867))
* **rules:** no own output style, each agent's own setting for short answers ([#2810](https://github.com/CedarLoom/cedarloom/issues/2810))
* **accounts:** the cswap accounts provider moves into its extension ([#2868](https://github.com/CedarLoom/cedarloom/issues/2868))

### Features

* **accounts:** the cswap accounts provider moves into its extension ([#2868](https://github.com/CedarLoom/cedarloom/issues/2868)) ([fddcfc6](https://github.com/CedarLoom/cedarloom/commit/fddcfc63e8ddf04ceb284fc0e0b4ab447cf40600))
* **app,cli:** filter tasks by who created them, who built them, problem and kind of work ([#2871](https://github.com/CedarLoom/cedarloom/issues/2871)) ([a663dfb](https://github.com/CedarLoom/cedarloom/commit/a663dfb3d0e8a224cf33e0270be8128774e63aeb))
* **cli,app:** cedarloom export writes an anonymous report to a file and sends nothing ([#2906](https://github.com/CedarLoom/cedarloom/issues/2906)) ([82d6a93](https://github.com/CedarLoom/cedarloom/commit/82d6a938fdca509cff8f800d56e891cab81396b0))
* **cli:** doctor checks CedarLoom only, and the setup skill advises on skills and memory ([#2920](https://github.com/CedarLoom/cedarloom/issues/2920)) ([5d89239](https://github.com/CedarLoom/cedarloom/commit/5d8923902a03aaffd504a2e9a1df47639ba89de7))
* **cli:** doctor compares the repository's settings with those CedarLoom relies on ([#2928](https://github.com/CedarLoom/cedarloom/issues/2928)) ([c48611a](https://github.com/CedarLoom/cedarloom/commit/c48611a1d1aae32846203b18f3567c676a0420b8))
* **cli:** failed --json commands print error codes, and the contract covers only promised documents ([#2916](https://github.com/CedarLoom/cedarloom/issues/2916)) ([b5d7a65](https://github.com/CedarLoom/cedarloom/commit/b5d7a65a1a3f61b6bbf51ea4e418e06adee0d440))
* **cli:** update, setup, doctor and config compare take the plugin in Copilot CLI ([#2872](https://github.com/CedarLoom/cedarloom/issues/2872)) ([87d9a37](https://github.com/CedarLoom/cedarloom/commit/87d9a378df72bdd12863d89e808750f89a1bd1c9))
* **flow:** the Implement flow reads a ticket's labels, and triages or refines it first where they say so ([#2864](https://github.com/CedarLoom/cedarloom/issues/2864)) ([8f6c821](https://github.com/CedarLoom/cedarloom/commit/8f6c8214355e1eae1dc9d06032e2c06d828c36bd))
* **guard:** every refusal names its rule, and guard list and guard test show the rules ([#2919](https://github.com/CedarLoom/cedarloom/issues/2919)) ([a57b81c](https://github.com/CedarLoom/cedarloom/commit/a57b81c4022ec75bc240f4c75ab8f20a58be7a3c))
* link the page on supporting the project from the docs site and the app ([#2958](https://github.com/CedarLoom/cedarloom/issues/2958)) ([0ce590c](https://github.com/CedarLoom/cedarloom/commit/0ce590c780da8b0cf34a72100ac6c93b24d261cd))
* **monitor:** each run records its setup, flow step and cause, and the skills script is the one mishap writer ([#2867](https://github.com/CedarLoom/cedarloom/issues/2867)) ([d64c7f9](https://github.com/CedarLoom/cedarloom/commit/d64c7f941bef5fbc27ad52843b351f395c9cb312))
* **monitor:** propose pruning unread reference files, and hold pull requests from kaizen proposals ([#2902](https://github.com/CedarLoom/cedarloom/issues/2902)) ([cc6adaa](https://github.com/CedarLoom/cedarloom/commit/cc6adaa57040b23e5dcd2dae598cdea8c4c3a3e5))
* **rules:** no own output style, each agent's own setting for short answers ([#2810](https://github.com/CedarLoom/cedarloom/issues/2810)) ([3445ca0](https://github.com/CedarLoom/cedarloom/commit/3445ca05bf5897c94f52c28549920a459dcc447b))
* **rules:** the start text is six short rules, and the guard checks an agent's comment ([#2817](https://github.com/CedarLoom/cedarloom/issues/2817)) ([8603f22](https://github.com/CedarLoom/cedarloom/commit/8603f22dd979c02561213edcfbec122ae1057d33))
* **watcher:** a pushed, unchanged scratch clone of a local folder goes after a day ([#2907](https://github.com/CedarLoom/cedarloom/issues/2907)) ([e059e23](https://github.com/CedarLoom/cedarloom/commit/e059e23e3ffef334b0307c5b9179cc96dd95230a))
* **watcher:** a triage run labels the open tickets that lack a risk or priority label ([#2914](https://github.com/CedarLoom/cedarloom/issues/2914)) ([a494e94](https://github.com/CedarLoom/cedarloom/commit/a494e94d08846a843659f7e039bba66fec0e1022))
* **watcher:** clean up when the disk gets low, and warn about runaway memory ([#2866](https://github.com/CedarLoom/cedarloom/issues/2866)) ([0cd12f8](https://github.com/CedarLoom/cedarloom/commit/0cd12f8a13d546fd12ec7bfe729e3f853d477e2f))
* **watcher:** one script checks host branch rules, branchRules sets them, and doctor names the missing ones ([#2900](https://github.com/CedarLoom/cedarloom/issues/2900)) ([09ed28d](https://github.com/CedarLoom/cedarloom/commit/09ed28d75341105efeb77a58545fde074a0009fe))


### Bug fixes

* **accounts:** core refuses a picked account whose active flag differs from its reading ([#2885](https://github.com/CedarLoom/cedarloom/issues/2885)) ([1c4f7ea](https://github.com/CedarLoom/cedarloom/commit/1c4f7ea252a4174cb67901b2dc26e9a76d64a14e))
* **attention:** a seen mark records its event time, so a later question on the same target shows again ([#2899](https://github.com/CedarLoom/cedarloom/issues/2899)) ([5f4b621](https://github.com/CedarLoom/cedarloom/commit/5f4b621bec4d588ec50358850899757e754712dc))
* **cli,bench:** setup installs only for the selected agents, and the bench refuses Copilot CLI before it plans ([#2912](https://github.com/CedarLoom/cedarloom/issues/2912)) ([438005a](https://github.com/CedarLoom/cedarloom/commit/438005a751885aa8c9afd7c94d4f1d530ea18508))
* **cli:** config compare names cedarloom update for an older install, and the site names every agent ([#2894](https://github.com/CedarLoom/cedarloom/issues/2894)) ([bfa88ab](https://github.com/CedarLoom/cedarloom/commit/bfa88abfac2fd764812978c5939d6b7d00277ee0))
* **cli:** the tasks contract allows a finished task without a score, and every todo step has a command or a page ([#2939](https://github.com/CedarLoom/cedarloom/issues/2939)) ([d4df660](https://github.com/CedarLoom/cedarloom/commit/d4df66029c6b1801adc47b7f45815efdeacf0738))
* **guard:** read gh copilot, the folder Copilot's shell keeps and a project's custom agents ([#2895](https://github.com/CedarLoom/cedarloom/issues/2895)) ([11ee666](https://github.com/CedarLoom/cedarloom/commit/11ee666fd611c1ced471f33c560d328ef283fbf9))
* **guard:** the comment check tells a dictation from a mention and checks each stdin text ([#2905](https://github.com/CedarLoom/cedarloom/issues/2905)) ([edc28d3](https://github.com/CedarLoom/cedarloom/commit/edc28d398dd8c9d03ebbf20e1996b654c33550ce))
* **guard:** the text of a shell's -c is found where the shell finds it ([#2942](https://github.com/CedarLoom/cedarloom/issues/2942)) ([5c0fd35](https://github.com/CedarLoom/cedarloom/commit/5c0fd350d3ae790f1b476ad35781d90bf72517d9))
* **plugin:** require cedarloom-skills ~0.10.0 ([#2921](https://github.com/CedarLoom/cedarloom/issues/2921)) ([4c9a3c5](https://github.com/CedarLoom/cedarloom/commit/4c9a3c5ec3b486451c5973bf7c57d414b9fdf448))
* **providers:** Forgejo's CI run reads and the time of a GitLab change request ([#2887](https://github.com/CedarLoom/cedarloom/issues/2887)) ([4f6aec7](https://github.com/CedarLoom/cedarloom/commit/4f6aec7e09491caf6683be8dd5176b33afc7dcef))
* **providers:** Forgejo's failed scheduled runs get their owner issue, and a tag's run is no branch's ([#2898](https://github.com/CedarLoom/cedarloom/issues/2898)) ([934ba5c](https://github.com/CedarLoom/cedarloom/commit/934ba5cda2e453218c30d95f32f5338883898ca8))
* **sandbox:** no process a sandboxed worker detached outlives its job ([#2891](https://github.com/CedarLoom/cedarloom/issues/2891)) ([ae1ac16](https://github.com/CedarLoom/cedarloom/commit/ae1ac163ce4268efbd5c2cee9fbbccf5815e8679))
* **setup:** setup runs the shape script itself, and the docs say every skill is user-only ([#2815](https://github.com/CedarLoom/cedarloom/issues/2815)) ([923dc8b](https://github.com/CedarLoom/cedarloom/commit/923dc8b8582493bb09260803ed9c8fb07acee9a3))
* **shared:** git calls refuse a repository whose own config makes Git LFS run a program ([#2904](https://github.com/CedarLoom/cedarloom/issues/2904)) ([ca9b38a](https://github.com/CedarLoom/cedarloom/commit/ca9b38ae4fe3c8a4d5bd9978fe0f576c03efcec4))
* tag runs are no branch's, a failed Forgejo job is no lost runner, and the bench refuses OpenCode ([#2917](https://github.com/CedarLoom/cedarloom/issues/2917)) ([12afbc0](https://github.com/CedarLoom/cedarloom/commit/12afbc09ad5e86e6b4e053079c923c7c6eaf7930))
* **watcher:** a flow run's open pull request counts toward the open and needs-owner limits ([#2930](https://github.com/CedarLoom/cedarloom/issues/2930)) ([ac20b12](https://github.com/CedarLoom/cedarloom/commit/ac20b1223173f5f11e5281c3fb4b3194ce382a56))
* **watcher:** a git call the cleanup ends at its time limit leaves no ssh behind ([#2896](https://github.com/CedarLoom/cedarloom/issues/2896)) ([6cd0013](https://github.com/CedarLoom/cedarloom/commit/6cd001330c78ab441aa2d23fd0944babe25530d2))
* **watcher:** a worker whose stop failed is not treated as ended ([#2910](https://github.com/CedarLoom/cedarloom/issues/2910)) ([05ee795](https://github.com/CedarLoom/cedarloom/commit/05ee79521a2f164738970a83842878ea43186543))
* **watcher:** issue editors are checked on every tracker ([#2923](https://github.com/CedarLoom/cedarloom/issues/2923)) ([183f479](https://github.com/CedarLoom/cedarloom/commit/183f4798c1928f71c2d4fd092ec0abd6efa591ac))
* **watcher:** outside issue titles get the same trust check as bodies ([#2886](https://github.com/CedarLoom/cedarloom/issues/2886)) ([b7758c3](https://github.com/CedarLoom/cedarloom/commit/b7758c3cc8c696f146c073fa67180d7b77c55aac))
* **watcher:** the scratch cleanup keeps the sessions open in an accounts provider's profiles ([#2890](https://github.com/CedarLoom/cedarloom/issues/2890)) ([e2f52aa](https://github.com/CedarLoom/cedarloom/commit/e2f52aad2e7a3820842c3a7cb80cb707ebfb0031))

## [0.62.0](https://github.com/CedarLoom/cedarloom/compare/v0.61.0...v0.62.0) (2026-12-23)


### ⚠ BREAKING CHANGES

* **hosts:** a plugin for GitHub Copilot CLI ([#2869](https://github.com/CedarLoom/cedarloom/issues/2869))
* **guard:** guard, hooks, extensions and skill scripts read host facts from the registry ([#2804](https://github.com/CedarLoom/cedarloom/issues/2804))
* **sandbox:** run workers under srt 0.0.84 ([#2842](https://github.com/CedarLoom/cedarloom/issues/2842))

### Features

* **app:** the Agents tab shows the default of judge, improve and analyze also when a config sets the role ([#2838](https://github.com/CedarLoom/cedarloom/issues/2838)) ([872373b](https://github.com/CedarLoom/cedarloom/commit/872373b19d2f4a23e187e4a458aa30930c378107))
* **extensions:** the catalog names ponytail v0.4.0 ([#2843](https://github.com/CedarLoom/cedarloom/issues/2843)) ([e297122](https://github.com/CedarLoom/cedarloom/commit/e2971226d9bbe1b5f4ca22bbeb414e36b6e402c4))
* **guard:** guard, hooks, extensions and skill scripts read host facts from the registry ([#2804](https://github.com/CedarLoom/cedarloom/issues/2804)) ([9c39002](https://github.com/CedarLoom/cedarloom/commit/9c390028a8282ecb6876566ca0b698cdd8dec2fb))
* **hosts:** a plugin for GitHub Copilot CLI ([#2869](https://github.com/CedarLoom/cedarloom/issues/2869)) ([4106a6c](https://github.com/CedarLoom/cedarloom/commit/4106a6c58379e0338cbb8df28ed33f9651943af5))
* **providers:** Gitea and Forgejo fire pr.conflicted, Forgejo fires workflow.completed ([#2839](https://github.com/CedarLoom/cedarloom/issues/2839)) ([e253bd7](https://github.com/CedarLoom/cedarloom/commit/e253bd7212bc6996b1cb5027ba59c66818f5fd59))
* **setup:** npm publishing as a job in the user's own repository ([#2844](https://github.com/CedarLoom/cedarloom/issues/2844)) ([7884e37](https://github.com/CedarLoom/cedarloom/commit/7884e3783e824e7dda4363ba54f3de9d04b3c59b))
* **watcher:** queued pull requests are left alone, a finding takes one out, and a job that got no runner runs again ([#2861](https://github.com/CedarLoom/cedarloom/issues/2861)) ([2a33bb3](https://github.com/CedarLoom/cedarloom/commit/2a33bb3b2cbc390559a6f50d00d3cb1957ea4e5a))


### Bug fixes

* **guard:** a push the guard cannot tell from a tag's is not called a release ([#2875](https://github.com/CedarLoom/cedarloom/issues/2875)) ([fe58825](https://github.com/CedarLoom/cedarloom/commit/fe588250445529ef6b40b48b9eb9c06b156752ed))
* **sandbox:** run workers under srt 0.0.84 ([#2842](https://github.com/CedarLoom/cedarloom/issues/2842)) ([bc7ecee](https://github.com/CedarLoom/cedarloom/commit/bc7ecee9d21f2a995fef34fa2bed6cc3ed5245c6))
* **watcher:** a task whose issue closed or is no longer ready leaves the queue ([#2857](https://github.com/CedarLoom/cedarloom/issues/2857)) ([c3ba2c5](https://github.com/CedarLoom/cedarloom/commit/c3ba2c51fb8224341d3c969d481bb9810ef0e3d7))

## [0.61.0](https://github.com/CedarLoom/cedarloom/compare/v0.60.0...v0.61.0) (2026-12-22)


### ⚠ BREAKING CHANGES

* **plugin:** require cedarloom-skills ~0.9.0 ([#2831](https://github.com/CedarLoom/cedarloom/issues/2831))
* **model:** remove the Colab batch provider and the Colab model server ([#2795](https://github.com/CedarLoom/cedarloom/issues/2795))
* **watcher:** Plain builds once more on the critical model when its changed files are critical ([#2799](https://github.com/CedarLoom/cedarloom/issues/2799))
* **plugin:** require cedarloom-skills ~0.8.0 ([#2774](https://github.com/CedarLoom/cedarloom/issues/2774))
* **watcher:** a pull request that no flow run built is reviewed only where its flow reviews ([#2768](https://github.com/CedarLoom/cedarloom/issues/2768))
* **health:** the plugin's state folder follows CEDARLOOM_STATE_DIR as the app's does, and health reads the app's metrics from it ([#2740](https://github.com/CedarLoom/cedarloom/issues/2740))
* **session:** a worker's hooks run with a fixed environment ([#2748](https://github.com/CedarLoom/cedarloom/issues/2748))

### Features

* **app:** show usage as percent used or percent left ([#2791](https://github.com/CedarLoom/cedarloom/issues/2791)) ([8a5d586](https://github.com/CedarLoom/cedarloom/commit/8a5d586da8832e383821cb42ee6424e027e3bba5))
* **app:** the Agents tab sets every model role by model, grade or risk class ([#2816](https://github.com/CedarLoom/cedarloom/issues/2816)) ([c741ed0](https://github.com/CedarLoom/cedarloom/commit/c741ed0754f930375c577955fe6e8c5031bcfbb5))
* **app:** the error of an unreadable document links a filled-in issue ([#2790](https://github.com/CedarLoom/cedarloom/issues/2790)) ([7491782](https://github.com/CedarLoom/cedarloom/commit/7491782b601654afd09117b4840d94d9581d47f1))
* **bench:** keep a failed check's output and report the model each run ran ([#2759](https://github.com/CedarLoom/cedarloom/issues/2759)) ([1967cc2](https://github.com/CedarLoom/cedarloom/commit/1967cc240516461ec969df7065020d10ad5217f6))
* **guard:** ordinary work passes, and a text edit is logged with what it drops ([#2770](https://github.com/CedarLoom/cedarloom/issues/2770)) ([dd93ceb](https://github.com/CedarLoom/cedarloom/commit/dd93cebbbedfaf39f28944251c062373482f7a49))
* **review:** on a public repository, security findings are posted without their details ([#2775](https://github.com/CedarLoom/cedarloom/issues/2775)) ([41007fe](https://github.com/CedarLoom/cedarloom/commit/41007fe348d643edca40c358c851aec1c54cb8bf))
* **watcher:** a pull request that no flow run built is reviewed only where its flow reviews ([#2768](https://github.com/CedarLoom/cedarloom/issues/2768)) ([2e16acd](https://github.com/CedarLoom/cedarloom/commit/2e16acd0dda6b57918f7790edf8fb881f91d70d0))
* **watcher:** Plain builds once more on the critical model when its changed files are critical ([#2799](https://github.com/CedarLoom/cedarloom/issues/2799)) ([0bcdfd3](https://github.com/CedarLoom/cedarloom/commit/0bcdfd32d5c1901c95741d92b24523f9f169edb1))


### Bug fixes

* **app:** show a provider's account actions in its agent section ([#2793](https://github.com/CedarLoom/cedarloom/issues/2793)) ([4e2432a](https://github.com/CedarLoom/cedarloom/commit/4e2432aed6fcec940c2042e4d90754cc3bbc7183))
* **cli:** install the skills plugin from its built tag ([#2830](https://github.com/CedarLoom/cedarloom/issues/2830)) ([ed5c3bd](https://github.com/CedarLoom/cedarloom/commit/ed5c3bdf626f5e885556aab06caff770c7f1a38a))
* **cli:** update repairs a broken install of its own version and always restarts the watcher ([#2769](https://github.com/CedarLoom/cedarloom/issues/2769)) ([94f0c9e](https://github.com/CedarLoom/cedarloom/commit/94f0c9e1388ab7a103fc57a480bd9da955b63a01))
* **gate:** a gate cut off reports as timed out or killed, and the app keeps one list per ordered setting ([#2757](https://github.com/CedarLoom/cedarloom/issues/2757)) ([46c3539](https://github.com/CedarLoom/cedarloom/commit/46c35396558fe5fc746b68f46e829833ca0d109a))
* **guard:** text others write is read in linear time ([#2808](https://github.com/CedarLoom/cedarloom/issues/2808)) ([21d1a68](https://github.com/CedarLoom/cedarloom/commit/21d1a681142a6029fe24fb8ae838257e408e00db))
* **guard:** the guard reads every word of a call ([#2812](https://github.com/CedarLoom/cedarloom/issues/2812)) ([d4d2a75](https://github.com/CedarLoom/cedarloom/commit/d4d2a753977e9aecfa70c476bf8ec5936231f7fd))
* **health:** the plugin's state folder follows CEDARLOOM_STATE_DIR as the app's does, and health reads the app's metrics from it ([#2740](https://github.com/CedarLoom/cedarloom/issues/2740)) ([29c9721](https://github.com/CedarLoom/cedarloom/commit/29c97210b6090f616dc4f09085f62ec9210c3ad6))
* **plugin:** require cedarloom-skills ~0.8.0 ([#2774](https://github.com/CedarLoom/cedarloom/issues/2774)) ([39b42b8](https://github.com/CedarLoom/cedarloom/commit/39b42b89b4daddd3aa5322008be462bcf711b0a1))
* **plugin:** require cedarloom-skills ~0.9.0 ([#2831](https://github.com/CedarLoom/cedarloom/issues/2831)) ([d850075](https://github.com/CedarLoom/cedarloom/commit/d850075eeee2e8ad73e8918486dccb60eb46ceef))
* **session:** a worker's hooks run with a fixed environment ([#2748](https://github.com/CedarLoom/cedarloom/issues/2748)) ([f844c57](https://github.com/CedarLoom/cedarloom/commit/f844c5743224f203e38c974d8a8edd45f542e324))
* **setup:** release workflows create the Release with Workflows write ([#2764](https://github.com/CedarLoom/cedarloom/issues/2764)) ([c7eea86](https://github.com/CedarLoom/cedarloom/commit/c7eea86f341f1221e31f0e22e22b89eb37667780))
* **tasks:** tasks --json prints every key for records older than a field ([#2782](https://github.com/CedarLoom/cedarloom/issues/2782)) ([a67d282](https://github.com/CedarLoom/cedarloom/commit/a67d2824a8d209becaa05ebcf99b7da4f93ad1e7))


### Performance

* **hooks:** the guard and the other hooks start from a compile cache, with no needless process ([#2761](https://github.com/CedarLoom/cedarloom/issues/2761)) ([139d707](https://github.com/CedarLoom/cedarloom/commit/139d70719021db49044bc6a133411aef19c1505c))
* **watcher:** the daily cleanup reads merged pull requests once per repository and empties the old compile cache ([#2789](https://github.com/CedarLoom/cedarloom/issues/2789)) ([85f4a31](https://github.com/CedarLoom/cedarloom/commit/85f4a31a4b4402c5a52677d71d0d945d3322ec3f))


### Refactoring

* **model:** remove the Colab batch provider and the Colab model server ([#2795](https://github.com/CedarLoom/cedarloom/issues/2795)) ([0a0a260](https://github.com/CedarLoom/cedarloom/commit/0a0a2602bbded087eb57812fd064530cbe9d3ff4))

## [0.60.0](https://github.com/CedarLoom/cedarloom/compare/v0.59.0...v0.60.0) (2026-12-22)


### ⚠ BREAKING CHANGES

* **flow:** plain is the default flow for every risk class and risk picks the build model ([#2719](https://github.com/CedarLoom/cedarloom/issues/2719))
* **guard:** every delete form of a release tag is refused, and a push is read past a cd, a GIT_DIR and the repository's config ([#2739](https://github.com/CedarLoom/cedarloom/issues/2739))
* **watcher:** a release pull request's title and labels are read again at the merge, and a plan accepted while another run writes it loses no item ([#2736](https://github.com/CedarLoom/cedarloom/issues/2736))
* combine the open pull requests of 2026-12-21 ([#2713](https://github.com/CedarLoom/cedarloom/issues/2713))

### Features

* combine the open pull requests of 2026-12-21 ([#2713](https://github.com/CedarLoom/cedarloom/issues/2713)) ([3ef0577](https://github.com/CedarLoom/cedarloom/commit/3ef057756a9ed14136d51bf60ba898ac1bf9f323))
* **flow:** plain is the default flow for every risk class and risk picks the build model ([#2719](https://github.com/CedarLoom/cedarloom/issues/2719)) ([807105d](https://github.com/CedarLoom/cedarloom/commit/807105de3d583bc7b1e2962894477207b26028b3))
* support Claude Opus 5.6 and Claude Sonnet 5.6 ([#2733](https://github.com/CedarLoom/cedarloom/issues/2733)) ([5c5e8db](https://github.com/CedarLoom/cedarloom/commit/5c5e8dbdaec9300a1196032ef8da9e3b5554a3cb))
* **watcher:** stacked pull requests for a blocked issue, a split L ticket and an ordered series ([#2703](https://github.com/CedarLoom/cedarloom/issues/2703)) ([d23702b](https://github.com/CedarLoom/cedarloom/commit/d23702bb3c7ba33aa93e88e401968b46bf681985))


### Bug fixes

* **cli:** cedarloom update moves the command first, so a new release cannot stop it halfway ([#2742](https://github.com/CedarLoom/cedarloom/issues/2742)) ([3e5f815](https://github.com/CedarLoom/cedarloom/commit/3e5f815fee46071dd1777976f31a41215016db77))
* config keys, scores, reverts, health labels and docs from the review of [#2713](https://github.com/CedarLoom/cedarloom/issues/2713) ([#2732](https://github.com/CedarLoom/cedarloom/issues/2732)) ([06e7f28](https://github.com/CedarLoom/cedarloom/commit/06e7f2847597f7bd34f654e597a0cee68bc1316a))
* **guard:** every delete form of a release tag is refused, and a push is read past a cd, a GIT_DIR and the repository's config ([#2739](https://github.com/CedarLoom/cedarloom/issues/2739)) ([87b5f90](https://github.com/CedarLoom/cedarloom/commit/87b5f90e9548e1dac482f8b6d5004115719f75fa))
* **plugin:** the guard compares owner files by identity, and gate decisions need the owner ([#2734](https://github.com/CedarLoom/cedarloom/issues/2734)) ([faf6f49](https://github.com/CedarLoom/cedarloom/commit/faf6f49d5e1e04df3f56a2bbd569d576cab3b2fa))
* **plugin:** the guard keeps the owner's folders and each host's CedarLoom plugin and hooks in place ([#2738](https://github.com/CedarLoom/cedarloom/issues/2738)) ([39e1cfe](https://github.com/CedarLoom/cedarloom/commit/39e1cfe437d94e54028c25cb5db768b54deda621))
* **session:** a worker keeps its hooks on ([#2746](https://github.com/CedarLoom/cedarloom/issues/2746)) ([52a991c](https://github.com/CedarLoom/cedarloom/commit/52a991ca1dc1fe3f97e6850932d8728f8750de73))
* **session:** a worker keeps the plugins CedarLoom depends on ([#2737](https://github.com/CedarLoom/cedarloom/issues/2737)) ([453819e](https://github.com/CedarLoom/cedarloom/commit/453819e4050e1cc70ebf3a17bedd72f9c7a68543))
* **watcher:** a release pull request's title and labels are read again at the merge, and a plan accepted while another run writes it loses no item ([#2736](https://github.com/CedarLoom/cedarloom/issues/2736)) ([71e26b0](https://github.com/CedarLoom/cedarloom/commit/71e26b033b46e54a5c4529b5df00167655357d15))
* **watcher:** state that 0.59.0 left on disk no longer fails a flow run or stops a running model server ([#2731](https://github.com/CedarLoom/cedarloom/issues/2731)) ([521d0ae](https://github.com/CedarLoom/cedarloom/commit/521d0ae107076d2874fad21379587bf4aa8e3bff))

## [0.59.0](https://github.com/CedarLoom/cedarloom/compare/v0.58.0...v0.59.0) (2026-12-21)


### ⚠ BREAKING CHANGES

* **watcher:** release pull requests of release-please and changesets, scoped by actions.release allow and block lists ([#2717](https://github.com/CedarLoom/cedarloom/issues/2717))
* **flow:** plain is the default flow and the ready trigger ships on ([#2674](https://github.com/CedarLoom/cedarloom/issues/2674))
* **app:** every automatic run is an opt-in part shown under its feature, alerts.fix off by default, and settings switch per organization ([#2697](https://github.com/CedarLoom/cedarloom/issues/2697))
* **extensions:** core owns each provider capability's schemas, published beside the CLI contract, and extensions may provide notify ([#2683](https://github.com/CedarLoom/cedarloom/issues/2683))
* **guard:** a tag push or tag ref write is a release, and actions.release scopes tags by allow and block lists ([#2681](https://github.com/CedarLoom/cedarloom/issues/2681))
* **app:** remove the 14 view redirects, GET /api/doctor and the readers of old state ([#2636](https://github.com/CedarLoom/cedarloom/issues/2636))
* **extensions:** an extension action runs only on a confirmation or a grant, and the guard protects the store ([#2670](https://github.com/CedarLoom/cedarloom/issues/2670))
* **guard:** a ready action row decides whether a session may add the ready label, by risk class ([#2667](https://github.com/CedarLoom/cedarloom/issues/2667))
* **flow:** the built-in flows are Shape and Build, flow.default is Build, and the default triggers are shape and build ([#2517](https://github.com/CedarLoom/cedarloom/issues/2517))

### Features

* **app:** a task override sets a vendor, a model and an effort for each step of its flow, named as the owner reads them ([#2486](https://github.com/CedarLoom/cedarloom/issues/2486)) ([83cb407](https://github.com/CedarLoom/cedarloom/commit/83cb40777fdf3f42eaa904b2c3734508cc48fdc4))
* **app:** every automatic run is an opt-in part shown under its feature, alerts.fix off by default, and settings switch per organization ([#2697](https://github.com/CedarLoom/cedarloom/issues/2697)) ([0c94c01](https://github.com/CedarLoom/cedarloom/commit/0c94c01de5c641fadc7772ddb5b6b49f26adda1c))
* **app:** Projects shows each repository's default branch, latest merged pull request, clone sync and unreleased commits ([#2640](https://github.com/CedarLoom/cedarloom/issues/2640)) ([c9d4fe1](https://github.com/CedarLoom/cedarloom/commit/c9d4fe1bcf6f16e8501d62b47d462371b39d9e6f))
* **app:** remove the 14 view redirects, GET /api/doctor and the readers of old state ([#2636](https://github.com/CedarLoom/cedarloom/issues/2636)) ([b84c9a4](https://github.com/CedarLoom/cedarloom/commit/b84c9a4bfb5fe2ea062993daba0761fa3a6eea95))
* **app:** the app records its startup, render and API timings and client errors for cedarloom health ([#2652](https://github.com/CedarLoom/cedarloom/issues/2652)) ([fac9383](https://github.com/CedarLoom/cedarloom/commit/fac93837089b8625b116d78b11c271c2deb46aa1))
* **app:** the task page tails a running flow step's log ([#2682](https://github.com/CedarLoom/cedarloom/issues/2682)) ([46f1364](https://github.com/CedarLoom/cedarloom/commit/46f1364c3c21124242314d1d74827c56dd39c353))
* **away:** the return marks the entries it presented as seen in the attention store ([#2653](https://github.com/CedarLoom/cedarloom/issues/2653)) ([e6a424d](https://github.com/CedarLoom/cedarloom/commit/e6a424d4725bd6b0b4b23881d2d81279d1dbbc67))
* **cli:** cedarloom health --json checks every part of CedarLoom with no model call ([#2641](https://github.com/CedarLoom/cedarloom/issues/2641)) ([6ea8f86](https://github.com/CedarLoom/cedarloom/commit/6ea8f86500f3667efc55e65eb454943882a73823))
* **cli:** cedarloom history lists what a person did, from a new actions.jsonl the write commands append to ([#2644](https://github.com/CedarLoom/cedarloom/issues/2644)) ([5a304a4](https://github.com/CedarLoom/cedarloom/commit/5a304a4d1f0d15870f665df85529cf6b5b4fd5c3))
* **cli:** cedarloom run list --json says what each open flow run waits for ([#2567](https://github.com/CedarLoom/cedarloom/issues/2567)) ([706c750](https://github.com/CedarLoom/cedarloom/commit/706c750c04e74132b6fae9b6ea42bccf6fab4bb3))
* **config:** a role names a grade with an effort or an effort range ([#2613](https://github.com/CedarLoom/cedarloom/issues/2613)) ([c410113](https://github.com/CedarLoom/cedarloom/commit/c410113ea560f4f48ce3e48840674bc7512a44e8))
* **config:** actions rows of dependencies, configEdits and dispatch take allow and block lists ([#2572](https://github.com/CedarLoom/cedarloom/issues/2572)) ([e97b87a](https://github.com/CedarLoom/cedarloom/commit/e97b87ace730cacba6b8d664e35db2e75ef9c5b7))
* **extensions:** an extension may provide a batch provider ([#2712](https://github.com/CedarLoom/cedarloom/issues/2712)) ([9f2b27e](https://github.com/CedarLoom/cedarloom/commit/9f2b27ea7a812dead879b71b120f23ddd1bd13a7))
* **extensions:** core owns each provider capability's schemas, published beside the CLI contract, and extensions may provide notify ([#2683](https://github.com/CedarLoom/cedarloom/issues/2683)) ([5be7f1b](https://github.com/CedarLoom/cedarloom/commit/5be7f1bc1f0987e5b066669ab75cf1149132995a))
* **flow:** a flow template can chain flows, and the built-in Full runs Shape then Build on the issue Shape filed ([#2518](https://github.com/CedarLoom/cedarloom/issues/2518)) ([0590d4b](https://github.com/CedarLoom/cedarloom/commit/0590d4bace172dda0f1b7c8e3d88382a57ff459d))
* **flow:** a script step can run the owner's command from a builtin or user template ([#2504](https://github.com/CedarLoom/cedarloom/issues/2504)) ([cc94044](https://github.com/CedarLoom/cedarloom/commit/cc94044590b6058368352da74bcdbdce2a6ae451))
* **flow:** agent steps of one flow run share a draft ([#2688](https://github.com/CedarLoom/cedarloom/issues/2688)) ([c1a7767](https://github.com/CedarLoom/cedarloom/commit/c1a77670b143536b6c79f1a4e4c1bb58c3570762))
* **flow:** plain is the default flow and the ready trigger ships on ([#2674](https://github.com/CedarLoom/cedarloom/issues/2674)) ([0cb8f8f](https://github.com/CedarLoom/cedarloom/commit/0cb8f8fbddeea2fe3d31b196a9be05cb3a1a10fd))
* **flow:** runs follow project flow templates under the tighten-only checks ([#2549](https://github.com/CedarLoom/cedarloom/issues/2549)) ([b2f4590](https://github.com/CedarLoom/cedarloom/commit/b2f4590a8dd67135e0cae97f192d29a1c14e5914))
* **flow:** the built-in flows are Shape and Build, flow.default is Build, and the default triggers are shape and build ([#2517](https://github.com/CedarLoom/cedarloom/issues/2517)) ([4360f93](https://github.com/CedarLoom/cedarloom/commit/4360f9343321437839a5b1c6e38e02d6c9ec22ae))
* **guard:** a Codex worker does not start while its guard hook does not run, and a guard failure reaches the owner ([#2576](https://github.com/CedarLoom/cedarloom/issues/2576)) ([36a4d0c](https://github.com/CedarLoom/cedarloom/commit/36a4d0c5a1a990e0e6f726e479bb8072a1a3e441))
* **guard:** a ready action row decides whether a session may add the ready label, by risk class ([#2667](https://github.com/CedarLoom/cedarloom/issues/2667)) ([1adc13b](https://github.com/CedarLoom/cedarloom/commit/1adc13b4aedc011ef8b2d0822f6da6374198679d))
* **guard:** a tag push or tag ref write is a release, and actions.release scopes tags by allow and block lists ([#2681](https://github.com/CedarLoom/cedarloom/issues/2681)) ([af7da9d](https://github.com/CedarLoom/cedarloom/commit/af7da9d7b12798af16af11c638e6944b4360b037))
* **monitor:** the usage scan measures startup context, cache rewrites and tool result sizes ([#2662](https://github.com/CedarLoom/cedarloom/issues/2662)) ([4e970e6](https://github.com/CedarLoom/cedarloom/commit/4e970e6820c621132bf5124015d6a8c28bdce509))
* **orca:** the orca session provider reports usage limits and continues the stopped worker ([#2690](https://github.com/CedarLoom/cedarloom/issues/2690)) ([d18e1dc](https://github.com/CedarLoom/cedarloom/commit/d18e1dcb183cc12603dbf3002952a3171eece09c))
* **providers:** cedarloom answer and doctor work on every issue provider ([#2671](https://github.com/CedarLoom/cedarloom/issues/2671)) ([c682385](https://github.com/CedarLoom/cedarloom/commit/c68238594234bad5a719ffb4c8a221dea223e38a))
* **providers:** issue.assigned, issue.matched and issue.status-changed on the trackers that have them ([#2625](https://github.com/CedarLoom/cedarloom/issues/2625)) ([0cb0395](https://github.com/CedarLoom/cedarloom/commit/0cb039504084574e8445894f37a5b60953f18647))
* **providers:** one branchRules read replaces ruleTypes, pullRequestRules and requiredReviewers ([#2661](https://github.com/CedarLoom/cedarloom/issues/2661)) ([93bdadf](https://github.com/CedarLoom/cedarloom/commit/93bdadf1d8dec9fd8882a4b2123ad3b51d02529d))
* **providers:** per-pull-request trigger events on GitLab, Gitea, Forgejo and Azure DevOps ([#2618](https://github.com/CedarLoom/cedarloom/issues/2618)) ([3056f9a](https://github.com/CedarLoom/cedarloom/commit/3056f9a583c351520acd9194b9d6698af1e19156))
* **providers:** required reviewers by path on GitLab and Azure DevOps, and Azure DevOps Advanced Security alerts ([#2649](https://github.com/CedarLoom/cedarloom/issues/2649)) ([782c46b](https://github.com/CedarLoom/cedarloom/commit/782c46b4a32acd6e7b47eac4e35255ceef8c9aef))
* **review:** a review can end needs-human when no spec or rule covers a change, and checks linked specs ([#2587](https://github.com/CedarLoom/cedarloom/issues/2587)) ([f904cb9](https://github.com/CedarLoom/cedarloom/commit/f904cb9a1baeacf466cc3c6c8574ec54fb82a167))
* **site:** a docs screenshot opens full size in a modal dialog on a click or Enter ([#2629](https://github.com/CedarLoom/cedarloom/issues/2629)) ([e950289](https://github.com/CedarLoom/cedarloom/commit/e950289d32aca5f662541309aa6c64d7bd51643e))
* **site:** the shared product switcher from @cedarloom/brand ([#2666](https://github.com/CedarLoom/cedarloom/issues/2666)) ([e6a8b56](https://github.com/CedarLoom/cedarloom/commit/e6a8b56a3f7ec7b5d632ee41805ef3bff255bbd0))
* **watcher:** a base branch's rules are kept a day per login ([#2695](https://github.com/CedarLoom/cedarloom/issues/2695)) ([16c2373](https://github.com/CedarLoom/cedarloom/commit/16c2373bf1999fbddf90349feafee874d06e3cc4))
* **watcher:** a conflict in a repository's generated files alone is regenerated without an agent ([#2565](https://github.com/CedarLoom/cedarloom/issues/2565)) ([a38a309](https://github.com/CedarLoom/cedarloom/commit/a38a3093c31780ac1b4a731b0d66d8fe42f96c17))
* **watcher:** a red default branch is fixed without an issue or a needs-human label ([#2715](https://github.com/CedarLoom/cedarloom/issues/2715)) ([bb86bbc](https://github.com/CedarLoom/cedarloom/commit/bb86bbc1e064f11502d38d3ee86f06fa725684b5))
* **watcher:** a review bot's check never holds a pull request ([#2547](https://github.com/CedarLoom/cedarloom/issues/2547)) ([7f9471a](https://github.com/CedarLoom/cedarloom/commit/7f9471a0ea5b84dcb19aebd14fbb7181ebdeedc2))
* **watcher:** an outside tracker's issue events fire the user triggers of its mapped repository ([#2637](https://github.com/CedarLoom/cedarloom/issues/2637)) ([f5fd8b0](https://github.com/CedarLoom/cedarloom/commit/f5fd8b0ce1c1aeb40f4130f815ecd612161814e2))
* **watcher:** related ready issues share one flow run and one pull request ([#2701](https://github.com/CedarLoom/cedarloom/issues/2701)) ([96aafbf](https://github.com/CedarLoom/cedarloom/commit/96aafbf9985419cc72e7113241a74f015df32587))
* **watcher:** release pull requests of release-please and changesets, scoped by actions.release allow and block lists ([#2717](https://github.com/CedarLoom/cedarloom/issues/2717)) ([df2708e](https://github.com/CedarLoom/cedarloom/commit/df2708eb1072d5fe59d465182e234972aa831158))
* **watcher:** the owner sets how each kind of the built-in owner-only paths answers ([#2559](https://github.com/CedarLoom/cedarloom/issues/2559)) ([a35c9d0](https://github.com/CedarLoom/cedarloom/commit/a35c9d042e00ddcab1504e65c4252e8ad9b63ec3))


### Bug fixes

* **app:** a read that failed stays shown as unreachable while it is asked again ([#2540](https://github.com/CedarLoom/cedarloom/issues/2540)) ([b1c2a9d](https://github.com/CedarLoom/cedarloom/commit/b1c2a9db7563d233a610530f848de5de33d4b145))
* **app:** an effort is offered only where it is valid for the vendor picked ([#2563](https://github.com/CedarLoom/cedarloom/issues/2563)) ([6d573ca](https://github.com/CedarLoom/cedarloom/commit/6d573ca8bfef1d9725e8068c94d528159332d22e))
* **away:** an Orca-dispatched structured worker counts as a session nobody answers in ([#2603](https://github.com/CedarLoom/cedarloom/issues/2603)) ([1064b93](https://github.com/CedarLoom/cedarloom/commit/1064b9359757316383b967abed2f7ddda46dee26))
* **ci:** the Pages deploy runs after a build while release-pr is skipped ([#2615](https://github.com/CedarLoom/cedarloom/issues/2615)) ([105b3d1](https://github.com/CedarLoom/cedarloom/commit/105b3d120ba8e3bb2b51e0a678e12d863219f772))
* **extensions:** an extension action runs only on a confirmation or a grant, and the guard protects the store ([#2670](https://github.com/CedarLoom/cedarloom/issues/2670)) ([c687079](https://github.com/CedarLoom/cedarloom/commit/c68707912f69390d6fd5f460e5c39a75415a562c))
* **guard:** a label refusal on an unread config names the config, not an owner's label ([#2573](https://github.com/CedarLoom/cedarloom/issues/2573)) ([b90bc7b](https://github.com/CedarLoom/cedarloom/commit/b90bc7b9d896b8b559d4f65939600cb146693155))
* **guard:** refuse calls whose program, command, route, method or options the shell hides ([#2569](https://github.com/CedarLoom/cedarloom/issues/2569)) ([77d4d61](https://github.com/CedarLoom/cedarloom/commit/77d4d614085134f6cd85c5f739f2191ec942a709))
* **providers:** a pull request's labels and comments reach it on every provider ([#2550](https://github.com/CedarLoom/cedarloom/issues/2550)) ([799ac82](https://github.com/CedarLoom/cedarloom/commit/799ac82d987f0b4eba843e721c9abfc012957c51))
* **release:** pack the CLI without the publish token and publish it from its own job ([#2546](https://github.com/CedarLoom/cedarloom/issues/2546)) ([c7b1920](https://github.com/CedarLoom/cedarloom/commit/c7b192039a92511943334998002d26e1d9091b40))
* **release:** the release workflow always uses the GitHub App token ([#2620](https://github.com/CedarLoom/cedarloom/issues/2620)) ([702688f](https://github.com/CedarLoom/cedarloom/commit/702688f4bab313274ca95f4cc7a15b13177ea28b))
* **review:** removing cl:needs-human answers a needs-human verdict as an owner approval of the head ([#2634](https://github.com/CedarLoom/cedarloom/issues/2634)) ([ec66a43](https://github.com/CedarLoom/cedarloom/commit/ec66a435079e003255ea0ca1a884a34eec395b57))
* **review:** specs count from the merge base, a fail outranks a missing spec, and the check is off without reviewSpecs ([#2617](https://github.com/CedarLoom/cedarloom/issues/2617)) ([3e08a21](https://github.com/CedarLoom/cedarloom/commit/3e08a21866cb2101bf4d02fe8f747b428cd21ca1))
* **security:** the GitHub App child sends only validated fields read from a stream ([#2621](https://github.com/CedarLoom/cedarloom/issues/2621)) ([6684fa4](https://github.com/CedarLoom/cedarloom/commit/6684fa48caa8099e44954397f99a5941104de2d7))
* **skills:** run the skills package's built .mjs in place under node_modules ([#2642](https://github.com/CedarLoom/cedarloom/issues/2642)) ([0e61988](https://github.com/CedarLoom/cedarloom/commit/0e6198814f5f3cc8beebc1b11448367295ea88e4))
* **test:** red main, trigger-runner tests record runs at the poll's time, not the real clock ([#2647](https://github.com/CedarLoom/cedarloom/issues/2647)) ([4ca4dca](https://github.com/CedarLoom/cedarloom/commit/4ca4dcac0dd30719a478e7281f069ff7fa80ff27))
* **test:** the background trigger holds test stamps its runs with the simulated clock ([#2645](https://github.com/CedarLoom/cedarloom/issues/2645)) ([617237e](https://github.com/CedarLoom/cedarloom/commit/617237ef9642314bf723cc03ce2c47c243f754b4))
* **watcher:** a flow run's review step reads worktree files that match the head it reviews ([#2664](https://github.com/CedarLoom/cedarloom/issues/2664)) ([afe1b36](https://github.com/CedarLoom/cedarloom/commit/afe1b36e5e120a8758bba097b31fcd502be37f36))
* **watcher:** a pull request's comments and label events are read from that pull request on every provider ([#2566](https://github.com/CedarLoom/cedarloom/issues/2566)) ([0b2fd00](https://github.com/CedarLoom/cedarloom/commit/0b2fd00a7427587107701eba526c44216a06a4c5))
* **watcher:** at needsHuman never, a flow run that ends without a pull request or escalated takes its default ([#2560](https://github.com/CedarLoom/cedarloom/issues/2560)) ([162d8f3](https://github.com/CedarLoom/cedarloom/commit/162d8f361e4bf2c296f527ab05143502b3c775ae))
* **watcher:** every file under providers is owner-only ([#2544](https://github.com/CedarLoom/cedarloom/issues/2544)) ([46df600](https://github.com/CedarLoom/cedarloom/commit/46df60001328eab956895fc747204c699cf52965))
* **watcher:** holds from a passing cause end without a restart ([#2557](https://github.com/CedarLoom/cedarloom/issues/2557)) ([bc4c941](https://github.com/CedarLoom/cedarloom/commit/bc4c941e0ddfb867867c572650c59290a5f1eb6a))
* **workflow:** the pr text kind writes the four-section body and workers stop only their own gate run ([#2668](https://github.com/CedarLoom/cedarloom/issues/2668)) ([04427e4](https://github.com/CedarLoom/cedarloom/commit/04427e40a3d0e20d28bc0a993f24f5fdb4b2e2a5))


### Performance

* **ci:** fewer shards, so a run starts fewer jobs and queues less under load ([#2602](https://github.com/CedarLoom/cedarloom/issues/2602)) ([20a12d0](https://github.com/CedarLoom/cedarloom/commit/20a12d051cbb579dc21a22f181611c911e25f775))


### Documentation

* **providers:** a support matrix generated from the provider declarations ([#2541](https://github.com/CedarLoom/cedarloom/issues/2541)) ([08442f8](https://github.com/CedarLoom/cedarloom/commit/08442f88299eeda4fb7c81a547fb6a4db407f580))

## [0.58.0](https://github.com/CedarLoom/cedarloom/compare/v0.57.0...v0.58.0) (2026-12-20)


### ⚠ BREAKING CHANGES

* **extensions:** extension schemas are checked by the bundled ajv in strict mode, with size and depth limits ([#2499](https://github.com/CedarLoom/cedarloom/issues/2499))
* **flow:** a flow step is a script, skill or instruction, and terminal is end ([#2500](https://github.com/CedarLoom/cedarloom/issues/2500))
* **guard:** releases, workflow runs, dependencies and config edits become actions ([#2485](https://github.com/CedarLoom/cedarloom/issues/2485))
* **workflow:** the pull request text puts a Before | After table in its Summary ([#2473](https://github.com/CedarLoom/cedarloom/issues/2473))
* **config:** scheduled runs become default schedule and merges triggers, a trigger's models set its run's, and schedules goes ([#2477](https://github.com/CedarLoom/cedarloom/issues/2477))

### Features

* **config:** scheduled runs become default schedule and merges triggers, a trigger's models set its run's, and schedules goes ([#2477](https://github.com/CedarLoom/cedarloom/issues/2477)) ([8cecdbc](https://github.com/CedarLoom/cedarloom/commit/8cecdbc060f372bfcdafb5985d49d26814b1a6eb))
* **extensions:** extension schemas are checked by the bundled ajv in strict mode, with size and depth limits ([#2499](https://github.com/CedarLoom/cedarloom/issues/2499)) ([9e8f5b4](https://github.com/CedarLoom/cedarloom/commit/9e8f5b4f62a378f3603205cfd023b7579938a0c0))
* **flow:** a flow step is a script, skill or instruction, and terminal is end ([#2500](https://github.com/CedarLoom/cedarloom/issues/2500)) ([11d76d3](https://github.com/CedarLoom/cedarloom/commit/11d76d3c91ae476cc5877b65aeb1ca8e308d247f))
* **guard:** releases, workflow runs, dependencies and config edits become actions ([#2485](https://github.com/CedarLoom/cedarloom/issues/2485)) ([e7e2ebc](https://github.com/CedarLoom/cedarloom/commit/e7e2ebcb5b333c3be63e4d4d167195c865a09ad0))
* **plugin:** front matter and openai.yaml are read with the bundled yaml package ([#2483](https://github.com/CedarLoom/cedarloom/issues/2483)) ([ede965e](https://github.com/CedarLoom/cedarloom/commit/ede965e0a5ff540ff2abd8477287ea6609f69f2e))
* **release:** the release bundles the plugin's pinned packages into a generated ref that installs and updates follow ([#2464](https://github.com/CedarLoom/cedarloom/issues/2464)) ([5aed485](https://github.com/CedarLoom/cedarloom/commit/5aed485c9ee2566905ebdabd56073bd3c21af837))
* **watcher:** a cl:risk:&lt;class&gt; label sets a task's risk class, and only the owner lowers it ([#2498](https://github.com/CedarLoom/cedarloom/issues/2498)) ([3ca2239](https://github.com/CedarLoom/cedarloom/commit/3ca2239bd2564e1cd2e24e4394211f5afe6785ef))
* **watcher:** trigger precheck command and backoff after failed runs ([#2496](https://github.com/CedarLoom/cedarloom/issues/2496)) ([aa8bfaf](https://github.com/CedarLoom/cedarloom/commit/aa8bfafd10f240ccc87c432866662ecbdb1d3133))
* **workflow:** the pull request text puts a Before | After table in its Summary ([#2473](https://github.com/CedarLoom/cedarloom/issues/2473)) ([186f1bc](https://github.com/CedarLoom/cedarloom/commit/186f1bcef1910455f976613f9ad0969d9fd664d0))


### Bug fixes

* **watcher:** trigger models meet the build floor, and the default run triggers skip a time with no change ([#2488](https://github.com/CedarLoom/cedarloom/issues/2488)) ([5c8d89c](https://github.com/CedarLoom/cedarloom/commit/5c8d89c7276f4f8578dd51fa85edb705c9a652d8))
* **workflow:** threads and text warn on a refused user config and go on with the default providers ([#2493](https://github.com/CedarLoom/cedarloom/issues/2493)) ([3948445](https://github.com/CedarLoom/cedarloom/commit/3948445d297807d5104eae8550584c27e6a8b7df))

## [0.57.0](https://github.com/CedarLoom/cedarloom/compare/v0.56.0...v0.57.0) (2026-12-20)


### ⚠ BREAKING CHANGES

* **config:** humanAt levels as tables per action and risk class, with per-action overrides ([#2474](https://github.com/CedarLoom/cedarloom/issues/2474))
* **config:** humanAt with every, elevated, critical and never replaces ownerAsk and its levels ([#2455](https://github.com/CedarLoom/cedarloom/issues/2455))
* **watcher:** a run.ended trigger chains a flow run after a run ends, up to 3 deep ([#2438](https://github.com/CedarLoom/cedarloom/issues/2438))
* **app:** set a task's model override from the queue and task pages, and show each run's models with their source ([#2417](https://github.com/CedarLoom/cedarloom/issues/2417))
* **guard:** removals follow ownerAsk bypass, allowRemovals is gone ([#2423](https://github.com/CedarLoom/cedarloom/issues/2423))
* **watcher:** start hold and pause follow measured CPU use; worker containers stop when their job ends or waits ([#2419](https://github.com/CedarLoom/cedarloom/issues/2419))
* **watcher:** every ready issue and alert fix starts a flow run, also without worktrees or on Colab-only candidates ([#2395](https://github.com/CedarLoom/cedarloom/issues/2395))
* **config:** an owners section in the user config that each repository of the owner inherits ([#2394](https://github.com/CedarLoom/cedarloom/issues/2394))

### Features

* **app:** set a task's model override from the queue and task pages, and show each run's models with their source ([#2417](https://github.com/CedarLoom/cedarloom/issues/2417)) ([3798b11](https://github.com/CedarLoom/cedarloom/commit/3798b11335c42f443903a50061b6d96b8eefa31c))
* **bench:** bench promote picks the cheapest configuration as good as the best per risk class, and the Bench page applies its models change once confirmed ([#2428](https://github.com/CedarLoom/cedarloom/issues/2428)) ([cffbb1f](https://github.com/CedarLoom/cedarloom/commit/cffbb1f19e1ef7d0f42a73ba1cee225af8c76818))
* **bench:** bench run --mode flow runs each configuration through a flow template, and report, promote and the app show fix rounds ([#2453](https://github.com/CedarLoom/cedarloom/issues/2453)) ([31b71cd](https://github.com/CedarLoom/cedarloom/commit/31b71cd49c9dcf3fc11ae01038b6a603d34e402a))
* **bench:** bench run plans each configuration in each of several efforts, with a token estimate before Start ([#2420](https://github.com/CedarLoom/cedarloom/issues/2420)) ([e0aec5c](https://github.com/CedarLoom/cedarloom/commit/e0aec5cb3d1141f939bf4b6262ae12db15667a77))
* **bench:** report --latest, and kept diffs, contamination marks and agent usage limits read right ([#2437](https://github.com/CedarLoom/cedarloom/issues/2437)) ([3623e64](https://github.com/CedarLoom/cedarloom/commit/3623e6408f1c34f21099df26b6f7310b7e3d18f1))
* **bench:** start a bench run by hand from the CLI and the app with picked tasks, configurations, grade, effort and k ([#2398](https://github.com/CedarLoom/cedarloom/issues/2398)) ([9ae7e99](https://github.com/CedarLoom/cedarloom/commit/9ae7e99974571f519a24a45e75db3194cac8e4e4))
* **cli:** cedarloom model sets a task's model override from the CLI, on every tracker ([#2399](https://github.com/CedarLoom/cedarloom/issues/2399)) ([44639ca](https://github.com/CedarLoom/cedarloom/commit/44639ca3cd326a6f3e2e2ce6f1dd11e995055ac7))
* **config:** an owners section in the user config that each repository of the owner inherits ([#2394](https://github.com/CedarLoom/cedarloom/issues/2394)) ([60c4002](https://github.com/CedarLoom/cedarloom/commit/60c40026dea5d4e6e0c1b89fcc92f0af4301f35a))
* **config:** humanAt levels as tables per action and risk class, with per-action overrides ([#2474](https://github.com/CedarLoom/cedarloom/issues/2474)) ([042514e](https://github.com/CedarLoom/cedarloom/commit/042514e876143a663b2675152f7c760ce3c4dd2b))
* **config:** humanAt with every, elevated, critical and never replaces ownerAsk and its levels ([#2455](https://github.com/CedarLoom/cedarloom/issues/2455)) ([e9f224d](https://github.com/CedarLoom/cedarloom/commit/e9f224dab8de66b558a4d5a1e3097454a35ce91b))
* **flow:** builtin maintain and backlog flow templates, and a done maintain run files its drafts as its plan issue ([#2449](https://github.com/CedarLoom/cedarloom/issues/2449)) ([19d6866](https://github.com/CedarLoom/cedarloom/commit/19d68669a150f71e75e2af585a209390cb5b4ea0))
* **guard:** allowRemovals returns, its default following the ownerAsk level ([#2435](https://github.com/CedarLoom/cedarloom/issues/2435)) ([c77414c](https://github.com/CedarLoom/cedarloom/commit/c77414c3cda81226c3518884113349550412f670))
* **guard:** only the owner changes the owner's settings, labels and overrides ([#2446](https://github.com/CedarLoom/cedarloom/issues/2446)) ([3658d8c](https://github.com/CedarLoom/cedarloom/commit/3658d8cbc137d138946f17fb1cd414442ef70141))
* **guard:** record outward actions, count them in overview and notice new unclassified kinds ([#2454](https://github.com/CedarLoom/cedarloom/issues/2454)) ([f1dcf8d](https://github.com/CedarLoom/cedarloom/commit/f1dcf8da71e3b929af55bc27a3a92cd1f95f20e1))
* **guard:** removals follow ownerAsk bypass, allowRemovals is gone ([#2423](https://github.com/CedarLoom/cedarloom/issues/2423)) ([c1c4000](https://github.com/CedarLoom/cedarloom/commit/c1c40008b60d8b507214a55df2fc736b046eb0a0))
* **models:** Gemini Helium replaces Hydrogen in the Antigravity grade rows ([#2409](https://github.com/CedarLoom/cedarloom/issues/2409)) ([c6f5e16](https://github.com/CedarLoom/cedarloom/commit/c6f5e16a804bb24becddb11bcbe0bad36eb9156c))
* **watcher:** a merges trigger fires after a count of merges to the default branch, and triggers list and preview show the merges left ([#2451](https://github.com/CedarLoom/cedarloom/issues/2451)) ([3c6ef14](https://github.com/CedarLoom/cedarloom/commit/3c6ef147556011a211ed731dd9cdacd17bf1dd65))
* **watcher:** a red or 12-hour release pull request and a refused config file are one owner step each ([#2408](https://github.com/CedarLoom/cedarloom/issues/2408)) ([d4ffb10](https://github.com/CedarLoom/cedarloom/commit/d4ffb103ea6c684d20073768fc2564b224de6220))
* **watcher:** a run.ended trigger chains a flow run after a run ends, up to 3 deep ([#2438](https://github.com/CedarLoom/cedarloom/issues/2438)) ([b03ae99](https://github.com/CedarLoom/cedarloom/commit/b03ae99c03c9a3170dfc1901223ce12bf23f293c))
* **watcher:** a writer's cl:model and cl:effort labels override a task's build, review and verify models, never below its risk class ([#2393](https://github.com/CedarLoom/cedarloom/issues/2393)) ([1fcafde](https://github.com/CedarLoom/cedarloom/commit/1fcafde00de399fd83490cfeabd89c6ee8e61c31))
* **watcher:** every ready issue and alert fix starts a flow run, also without worktrees or on Colab-only candidates ([#2395](https://github.com/CedarLoom/cedarloom/issues/2395)) ([81118a4](https://github.com/CedarLoom/cedarloom/commit/81118a401c9f9d2d771ad254b3a767b6d1edc323))
* **watcher:** schedule triggers and events without an issue start flow runs of no issue ([#2445](https://github.com/CedarLoom/cedarloom/issues/2445)) ([d357cd8](https://github.com/CedarLoom/cedarloom/commit/d357cd88b50777824beb3ed9530c10613ee5dae7))
* **watcher:** the poll fires enabled user triggers, and cedarloom triggers run starts a flow run ([#2432](https://github.com/CedarLoom/cedarloom/issues/2432)) ([3b5a1a7](https://github.com/CedarLoom/cedarloom/commit/3b5a1a703318f18c47d8e838c5922c99ea5b4808))


### Bug fixes

* **app:** a bench run counts as running on Windows only while its own process lives, and app-platforms runs on app pull requests ([#2471](https://github.com/CedarLoom/cedarloom/issues/2471)) ([de46aa3](https://github.com/CedarLoom/cedarloom/commit/de46aa341df1e103004e1cc7428db4b135a56fa5))
* **app:** refresh the Firefox baselines of Bench, Health, Queue and Task ([#2462](https://github.com/CedarLoom/cedarloom/issues/2462)) ([d668f3a](https://github.com/CedarLoom/cedarloom/commit/d668f3a42bd5dcedb992a23d1185723a4b5895bb))
* **app:** the Changes clones screenshot test runs on a fixed clock ([#2397](https://github.com/CedarLoom/cedarloom/issues/2397)) ([2e2e39f](https://github.com/CedarLoom/cedarloom/commit/2e2e39f7594e6eaa907bf41ffb1836dfd324bf11))
* **app:** the Firefox agents baselines show the Organization config layer ([#2421](https://github.com/CedarLoom/cedarloom/issues/2421)) ([1efa2ef](https://github.com/CedarLoom/cedarloom/commit/1efa2ef7afa11ee0dab6d8d0e13bcd98293756f7))
* **bench:** preflight, task screening and the usage hold check a flow run's review agent too ([#2469](https://github.com/CedarLoom/cedarloom/issues/2469)) ([516c53e](https://github.com/CedarLoom/cedarloom/commit/516c53e206d763d114f7121100b51b08f87f7b4a))
* **flow:** a recheck at blocking also runs after a fix round rejected a finding ([#2411](https://github.com/CedarLoom/cedarloom/issues/2411)) ([bb68013](https://github.com/CedarLoom/cedarloom/commit/bb68013c5435f346642abb9c705c4b119bec85f5))
* **guard:** the guard fails closed on every agent when its hook cannot load or decide ([#2465](https://github.com/CedarLoom/cedarloom/issues/2465)) ([2f8ca9a](https://github.com/CedarLoom/cedarloom/commit/2f8ca9a9f6dfada39c41df8a4f627f5912356cbd))
* **watcher:** a flow run checks each blob its reviewers read and its push carries against its ID ([#2422](https://github.com/CedarLoom/cedarloom/issues/2422)) ([8dec114](https://github.com/CedarLoom/cedarloom/commit/8dec1146dde6076fc3c4135b48e7bdd9874bc2c3))
* **watcher:** a flow run's checks gate waits for the checks classic branch protection requires ([#2425](https://github.com/CedarLoom/cedarloom/issues/2425)) ([c1ee348](https://github.com/CedarLoom/cedarloom/commit/c1ee3485c62135cd8e1b8db4f71781249fc061ac))
* **watcher:** a whole-agent usage-limit key ends at the first usage reading that reads the agent ([#2405](https://github.com/CedarLoom/cedarloom/issues/2405)) ([8a70b18](https://github.com/CedarLoom/cedarloom/commit/8a70b18ba0026d08d8ff666ee23d2b2ec4c17b6e))
* **watcher:** no follow-up starts on a pull request whose branch a lead works on in a worktree of the clone ([#2410](https://github.com/CedarLoom/cedarloom/issues/2410)) ([a6069f3](https://github.com/CedarLoom/cedarloom/commit/a6069f3641fdeb82f810f7fb4a75090840ae662e))
* **watcher:** start hold and pause follow measured CPU use; worker containers stop when their job ends or waits ([#2419](https://github.com/CedarLoom/cedarloom/issues/2419)) ([8686a8f](https://github.com/CedarLoom/cedarloom/commit/8686a8fc6b2326a7238bc79eb9b9fa8cae26bed8))

## [0.56.0](https://github.com/CedarLoom/cedarloom/compare/v0.55.0...v0.56.0) (2026-12-19)


### ⚠ BREAKING CHANGES

* **bench:** runs keep check output, an agent failure costs one run, and the report shows a task's true risk ([#2372](https://github.com/CedarLoom/cedarloom/issues/2372))

### Features

* **app:** a task's page shows its board card, the issue's Goal and Done when, and why a task has no run; a queued task reads Queued ([#2347](https://github.com/CedarLoom/cedarloom/issues/2347)) ([bffbb9e](https://github.com/CedarLoom/cedarloom/commit/bffbb9e868ca4974370c47c78e4750ac975c55f6))
* **app:** a task's run steps show a status icon and their duration ([#2339](https://github.com/CedarLoom/cedarloom/issues/2339)) ([d6e45a8](https://github.com/CedarLoom/cedarloom/commit/d6e45a8172abdad405a8bc330f20735301aa8534))
* **app:** an extension action the owner granted runs on a click without its confirmation ([#2356](https://github.com/CedarLoom/cedarloom/issues/2356)) ([f13da99](https://github.com/CedarLoom/cedarloom/commit/f13da990250528a196dc69376f25858e2d98f925))
* **app:** Changes lists the watched clones in one table with each clone's newest change ([#2350](https://github.com/CedarLoom/cedarloom/issues/2350)) ([84444a9](https://github.com/CedarLoom/cedarloom/commit/84444a9d39e69e92e8398c7ee4de0c1114c968d7))
* **app:** runs show a summary, step progress, per-template stats and a refresh selector; the repository filter keeps whole organizations beside repositories ([#2370](https://github.com/CedarLoom/cedarloom/issues/2370)) ([cd21670](https://github.com/CedarLoom/cedarloom/commit/cd216703f359fd3afa2c8e09b7fb373ae5a35a2f))
* **app:** the Accounts page shows one compact row per account, its actions placed by role ([#2358](https://github.com/CedarLoom/cedarloom/issues/2358)) ([c7b6bb4](https://github.com/CedarLoom/cedarloom/commit/c7b6bb487ab9cf80ebb1c8c620fd04dad16f9787))
* **app:** the repository filter opens a searchable panel from a button pinned under the brand ([#2354](https://github.com/CedarLoom/cedarloom/issues/2354)) ([38641a2](https://github.com/CedarLoom/cedarloom/commit/38641a2508deb8282cdf3047bedc75630bf8ad56))
* **app:** the top bar names every watcher state in one chip style, with Start, crashed, stale and offline states ([#2349](https://github.com/CedarLoom/cedarloom/issues/2349)) ([47559b7](https://github.com/CedarLoom/cedarloom/commit/47559b7c75f79acf7c2215cbeaa20b4920dc16b2))
* **bench:** opt-in retained trials and bench rescore ([#2341](https://github.com/CedarLoom/cedarloom/issues/2341)) ([584cc44](https://github.com/CedarLoom/cedarloom/commit/584cc44566f888921e6b4895fc3feb7021302f12))
* **bench:** runs keep check output, an agent failure costs one run, and the report shows a task's true risk ([#2372](https://github.com/CedarLoom/cedarloom/issues/2372)) ([2be6d0c](https://github.com/CedarLoom/cedarloom/commit/2be6d0c89a25ef48aa7229aad6dc6139d129a938))
* **ci:** a skills release outside the pin opens a pin pull request that merges itself when green ([#2336](https://github.com/CedarLoom/cedarloom/issues/2336)) ([fe33578](https://github.com/CedarLoom/cedarloom/commit/fe33578f2cfbc5b5813e52183a58a151eb7543b9))
* **cli:** cedarloom run log tails a flow step's output ([#2374](https://github.com/CedarLoom/cedarloom/issues/2374)) ([3e69d33](https://github.com/CedarLoom/cedarloom/commit/3e69d33d9912b3776e692794d3fe965e73fd6efb))
* **cli:** hold and release a queued task from the CLI and the app, and show the assignee ([#2373](https://github.com/CedarLoom/cedarloom/issues/2373)) ([241b02b](https://github.com/CedarLoom/cedarloom/commit/241b02b10d1266c64731cd5db1f1194fa18793b0))
* **flow:** the shape flow has an optional split step, the ready check accepts size L and ignores HTML comments ([#2344](https://github.com/CedarLoom/cedarloom/issues/2344)) ([578f238](https://github.com/CedarLoom/cedarloom/commit/578f238f777ee0deaf7c2878274c43dc9a0e38ab))
* **monitor:** a zero-token tests-run scorer and a config fingerprint on run end ([#2376](https://github.com/CedarLoom/cedarloom/issues/2376)) ([c772ec3](https://github.com/CedarLoom/cedarloom/commit/c772ec33c5cce0a206fe40104c917b4103cfe0c3))
* **watcher:** a diff footprint over a measured threshold raises run risk one class ([#2359](https://github.com/CedarLoom/cedarloom/issues/2359)) ([3c6c3cb](https://github.com/CedarLoom/cedarloom/commit/3c6c3cbb6b3a31b532ff4eefa419916ec6141061))
* **watcher:** a flow run re-reviews a head its follow-up moved, and the poll merges its pull request only at the head the run judged ([#2357](https://github.com/CedarLoom/cedarloom/issues/2357)) ([323e252](https://github.com/CedarLoom/cedarloom/commit/323e25223b9ba027c9e77eda9a09f5780537508d))
* **watcher:** a second or later follow-up logs whether each review bot thread lies on the last push, and measures report the would-skip share ([#2366](https://github.com/CedarLoom/cedarloom/issues/2366)) ([4c07aa7](https://github.com/CedarLoom/cedarloom/commit/4c07aa76f01f2a75aff7fddc07d7164a9b5b97f9))
* **watcher:** issue claims carry an owner and a heartbeat, a stale one is released, and claim release frees an owner's claims ([#2368](https://github.com/CedarLoom/cedarloom/issues/2368)) ([c2b8132](https://github.com/CedarLoom/cedarloom/commit/c2b813217d09f624aef68cc469cb89405ea499f6))
* **watcher:** security alert fixes start flow runs ([#2371](https://github.com/CedarLoom/cedarloom/issues/2371)) ([730dafa](https://github.com/CedarLoom/cedarloom/commit/730dafa59108edb2d9c53346dfda3b834a83b4d0))


### Bug fixes

* **app:** bench cells show runs not recorded yet and errors, and open their runs ([#2351](https://github.com/CedarLoom/cedarloom/issues/2351)) ([0b2ed68](https://github.com/CedarLoom/cedarloom/commit/0b2ed68004d0c35f70c10df052fba5ef1979894a))
* **app:** the command runner test waits for the child's stop trap before it stops the group ([#2364](https://github.com/CedarLoom/cedarloom/issues/2364)) ([91f236b](https://github.com/CedarLoom/cedarloom/commit/91f236bead2f4519302b62bbed996a33d6d1313f))
* **app:** the Firefox screenshot baselines show the repository filter panel ([#2391](https://github.com/CedarLoom/cedarloom/issues/2391)) ([0544190](https://github.com/CedarLoom/cedarloom/commit/0544190950debd3f0f6145d2054d776c3a37ae34))
* **bench:** add and screen check a task prompt against its reference tests, and the record keeps titles, k, planned cells and the session's tokens ([#2369](https://github.com/CedarLoom/cedarloom/issues/2369)) ([4aa277c](https://github.com/CedarLoom/cedarloom/commit/4aa277c472af44711be443fc0eba5e05bb1e4e7c))
* **bench:** bench runs get no forge access, and a run that reads its answer is marked contaminated ([#2335](https://github.com/CedarLoom/cedarloom/issues/2335)) ([267d136](https://github.com/CedarLoom/cedarloom/commit/267d136dfbdbea9c4f28cff80f507c699d471709))
* **watcher:** a flow run end whose tracker call failed settles its issue on a later poll ([#2343](https://github.com/CedarLoom/cedarloom/issues/2343)) ([f152474](https://github.com/CedarLoom/cedarloom/commit/f15247401c19d6273639bef8d3f27f0248e00de5))
* **watcher:** an alert fix run is named in alerts.json under the lock its end settles its alerts under ([#2390](https://github.com/CedarLoom/cedarloom/issues/2390)) ([3e613bd](https://github.com/CedarLoom/cedarloom/commit/3e613bd35a7a7a71bfe51d7aee484aea96fe7d69))
* **watcher:** queue holds pass the head, unlisted jobs end, a held account is picked around, ext run ends its action on SIGKILL, accounts print their kind ([#2352](https://github.com/CedarLoom/cedarloom/issues/2352)) ([952b507](https://github.com/CedarLoom/cedarloom/commit/952b507c37dc91240065bdb73562e53c05ec14e3))

## [0.55.0](https://github.com/CedarLoom/cedarloom/compare/v0.54.0...v0.55.0) (2026-12-19)


### ⚠ BREAKING CHANGES

* **plugin:** require cedarloom-skills ~0.7.0 ([#2333](https://github.com/CedarLoom/cedarloom/issues/2333))

### Features

* **watcher:** a ready issue left to builtin/default starts a flow run of the default template ([#2325](https://github.com/CedarLoom/cedarloom/issues/2325)) ([0d23e30](https://github.com/CedarLoom/cedarloom/commit/0d23e30886d8f884b59d52bf32eb701903796d1a))


### Bug fixes

* **plugin:** require cedarloom-skills ~0.7.0 ([#2333](https://github.com/CedarLoom/cedarloom/issues/2333)) ([9533b6e](https://github.com/CedarLoom/cedarloom/commit/9533b6e5833ba61473bbe691cb8add15fe703776))
* **plugin:** require cedarloom-skills ~0.7.0, the latest skills release ([#2334](https://github.com/CedarLoom/cedarloom/issues/2334)) ([98cbe0f](https://github.com/CedarLoom/cedarloom/commit/98cbe0f4f956ef0138abfadf33cebf72c0d7b4c4))

## [0.54.0](https://github.com/CedarLoom/cedarloom/compare/v0.53.0...v0.54.0) (2026-12-19)


### ⚠ BREAKING CHANGES

* **config:** a trigger names its flow in flow and the default flow is flow.default, trigger lists show each flow by name, and triggers and flows skills create them ([#2284](https://github.com/CedarLoom/cedarloom/issues/2284))
* **triggers:** the trigger form builds itself from the event catalog, GitHub issue, pull request, CI, release and push events, and a dry-run preview of a draft trigger ([#2262](https://github.com/CedarLoom/cedarloom/issues/2262))
* **watcher:** leftover bench and scoring runs need bench.auto and scoring.auto, off by default ([#2212](https://github.com/CedarLoom/cedarloom/issues/2212))
* **triggers:** an event catalog declares each trigger event and its fields, and schedule triggers recur in a timezone ([#2247](https://github.com/CedarLoom/cedarloom/issues/2247))
* **config:** default flow triggers ready and shape start label work, shape issues start flow runs, and the Triggers page marks them built-in ([#2239](https://github.com/CedarLoom/cedarloom/issues/2239))
* **config:** providers.issueMap entries name the outside tracker's issue provider ([#2246](https://github.com/CedarLoom/cedarloom/issues/2246))
* **away:** owner questions live in one store, and the per-clone local question queue goes ([#2228](https://github.com/CedarLoom/cedarloom/issues/2228))

### Features

* **app:** flows diagram on a React Flow canvas with dagre layout, grouped side outcomes, zoom, pan and minimap ([#2199](https://github.com/CedarLoom/cedarloom/issues/2199)) ([2862a7f](https://github.com/CedarLoom/cedarloom/commit/2862a7fabcb9f12a7955986d9dc20ba459f71c05))
* **app:** flows diagram runs top to bottom and scrolls with the page, with an outline and Full screen ([#2271](https://github.com/CedarLoom/cedarloom/issues/2271)) ([a039768](https://github.com/CedarLoom/cedarloom/commit/a039768468519b08dd1de7f12672adfb921f2237))
* **app:** flows panel edits parallel, fanOut and merge steps, undo keeps the address true, each draft keeps its own layout, and the canvas keeps the width at 1280px ([#2259](https://github.com/CedarLoom/cedarloom/issues/2259)) ([ce22ab1](https://github.com/CedarLoom/cedarloom/commit/ce22ab1de2205475347ab7f036addd26d1db4377))
* **app:** flows step panel with Duplicate to edit, palette, undo and redo, shortcuts and a live check that marks the failing step ([#2241](https://github.com/CedarLoom/cedarloom/issues/2241)) ([88e9f75](https://github.com/CedarLoom/cedarloom/commit/88e9f75cbb43c56b70f200965841c408b5503818))
* **app:** mark seen, dismiss, approve and restore in Home, the Inbox, the bell and Kaizen ([#2267](https://github.com/CedarLoom/cedarloom/issues/2267)) ([3d44a16](https://github.com/CedarLoom/cedarloom/commit/3d44a1622f61d5757529da01be218a0e616f3840))
* **app:** run a long-running extension action as a run its confirmation follows, with its lines, reply and Stop ([#2131](https://github.com/CedarLoom/cedarloom/issues/2131)) ([619e49c](https://github.com/CedarLoom/cedarloom/commit/619e49c6161aec44e30420aacc1d59c8700f56cd))
* **app:** the Accounts view shows a row per account and quota bucket, with whole-number meters and plain-word usage lines ([#2221](https://github.com/CedarLoom/cedarloom/issues/2221)) ([edfb34a](https://github.com/CedarLoom/cedarloom/commit/edfb34a0d7a9d7970ea17af248a5d95a50972cd6))
* **away:** coming back asks every queued question in one message, and questions asked while away reach the queue ([#2214](https://github.com/CedarLoom/cedarloom/issues/2214)) ([8051068](https://github.com/CedarLoom/cedarloom/commit/80510688ac3ec05e916eab595674a261a33abd4c))
* **away:** owner questions live in one store, and the per-clone local question queue goes ([#2228](https://github.com/CedarLoom/cedarloom/issues/2228)) ([9c3233f](https://github.com/CedarLoom/cedarloom/commit/9c3233f02d076cf62d2486753f49f374adb7d797))
* **cli:** cedarloom queue names each start's issue reference ([#2261](https://github.com/CedarLoom/cedarloom/issues/2261)) ([b6d0c29](https://github.com/CedarLoom/cedarloom/commit/b6d0c29770dbd2714e51c4737ff629f6518de699))
* **cli:** triggers remove deletes a trigger from one config layer, and the Triggers page deletes after a confirm step ([#2218](https://github.com/CedarLoom/cedarloom/issues/2218)) ([3a9dcc5](https://github.com/CedarLoom/cedarloom/commit/3a9dcc540fc6ec6a7f5cf8ad4a40cfa3776f4734))
* **config:** a trigger names its flow in flow and the default flow is flow.default, trigger lists show each flow by name, and triggers and flows skills create them ([#2284](https://github.com/CedarLoom/cedarloom/issues/2284)) ([30106ca](https://github.com/CedarLoom/cedarloom/commit/30106ca0ce028739ab8867f8c48e6c9da0e86af1))
* **config:** default flow triggers ready and shape start label work, shape issues start flow runs, and the Triggers page marks them built-in ([#2239](https://github.com/CedarLoom/cedarloom/issues/2239)) ([08a2d2b](https://github.com/CedarLoom/cedarloom/commit/08a2d2b3b3667974190b4ec4184cd2180767f9d7))
* **config:** providers.issueMap entries name the outside tracker's issue provider ([#2246](https://github.com/CedarLoom/cedarloom/issues/2246)) ([c511a47](https://github.com/CedarLoom/cedarloom/commit/c511a477cba2dd20116ba56ee1aaa080a454d663))
* **extensions:** a cards view kind with links, copy and action buttons, and commands that get the watched repositories ([#2219](https://github.com/CedarLoom/cedarloom/issues/2219)) ([f4136d1](https://github.com/CedarLoom/cedarloom/commit/f4136d1aa9fefd6344a0f7cd1ec9d6368016ea12))
* **flows:** cedarloom flow delete and a Delete in /flows remove a template at its planHash, and a merge step names its model ([#2277](https://github.com/CedarLoom/cedarloom/issues/2277)) ([4da0add](https://github.com/CedarLoom/cedarloom/commit/4da0adda1bc4729c963fe8acc8496ee5595251be))
* **flows:** the builtin/default template is named Default ([#2198](https://github.com/CedarLoom/cedarloom/issues/2198)) ([029c1d9](https://github.com/CedarLoom/cedarloom/commit/029c1d9b4e26f78c65b1e4faed1ae94ad3f2b1ab))
* **models:** default build role to standard grade ([#2220](https://github.com/CedarLoom/cedarloom/issues/2220)) ([72f6f1b](https://github.com/CedarLoom/cedarloom/commit/72f6f1b305cbc182aa9d080cb5804b295d135af2))
* one attention state for every entry that asks for the owner, kept behind the cedarloom command ([#2232](https://github.com/CedarLoom/cedarloom/issues/2232)) ([ea5ca86](https://github.com/CedarLoom/cedarloom/commit/ea5ca8629e83a72ff6098240ca8b88079582ca83))
* **triggers:** an event catalog declares each trigger event and its fields, and schedule triggers recur in a timezone ([#2247](https://github.com/CedarLoom/cedarloom/issues/2247)) ([4e2f8ac](https://github.com/CedarLoom/cedarloom/commit/4e2f8ac636cffdd9a2f2cc7be2c3ba104ae6b11c))
* **triggers:** Jira, Linear, Azure Boards, GitLab, Gitea and Forgejo issue events, issue.status-changed, and pull request, release and CI events on GitLab, Gitea, Forgejo and Azure DevOps ([#2280](https://github.com/CedarLoom/cedarloom/issues/2280)) ([1b3450e](https://github.com/CedarLoom/cedarloom/commit/1b3450e5ffd1e68db3b7ce649dd2d21666d34a15))
* **triggers:** the trigger form builds itself from the event catalog, GitHub issue, pull request, CI, release and push events, and a dry-run preview of a draft trigger ([#2262](https://github.com/CedarLoom/cedarloom/issues/2262)) ([2205247](https://github.com/CedarLoom/cedarloom/commit/220524721ee2219986da03633978100c626ff0bc))
* **watcher:** a flow run's pull request carries its build step's text, waits on a red check for the follow-ups, and records its closed event ([#2296](https://github.com/CedarLoom/cedarloom/issues/2296)) ([49999e6](https://github.com/CedarLoom/cedarloom/commit/49999e69c0a746fe3672a8b3fee39af7b6a737ec))
* **watcher:** a flow run's step job writes its ended event with usage to tasks.jsonl ([#2244](https://github.com/CedarLoom/cedarloom/issues/2244)) ([fefa643](https://github.com/CedarLoom/cedarloom/commit/fefa6434aa00e252d0417799a6f56122605ed1fb))
* **watcher:** a flow run's step worker asks, is capped, continues, is set aside and taken as a build worker is ([#2269](https://github.com/CedarLoom/cedarloom/issues/2269)) ([d138cfc](https://github.com/CedarLoom/cedarloom/commit/d138cfcb1d52fc9a46e961c7ef2b50566d594ec5))
* **watcher:** a template's merge step waits on the merge, and a flow run holds its pull request's owner gate ([#2289](https://github.com/CedarLoom/cedarloom/issues/2289)) ([1a6a511](https://github.com/CedarLoom/cedarloom/commit/1a6a5115cf634b2eafb467ffcb46765f47d3118d))
* **watcher:** flow runs run merge steps on a worker given their fanOut's targets, and a pick moves the run's head to the target it names ([#2213](https://github.com/CedarLoom/cedarloom/issues/2213)) ([259dfe1](https://github.com/CedarLoom/cedarloom/commit/259dfe182f3cf2b35357efb4eb72355a50776f20))
* **watcher:** leftover bench and scoring runs need bench.auto and scoring.auto, off by default ([#2212](https://github.com/CedarLoom/cedarloom/issues/2212)) ([1f66240](https://github.com/CedarLoom/cedarloom/commit/1f66240cce7ed1ac314a58fd9d3d7fc7254d7a96))
* **watcher:** outside tracker and queued issues start flow runs, and a flow run's build starts as a build worker does ([#2300](https://github.com/CedarLoom/cedarloom/issues/2300)) ([57efc2f](https://github.com/CedarLoom/cedarloom/commit/57efc2f4371bebd4d8c22e63bd4e36922414e9be))
* **watcher:** queued and labelled ready issues take turns at worker slots ([#2216](https://github.com/CedarLoom/cedarloom/issues/2216)) ([e48d888](https://github.com/CedarLoom/cedarloom/commit/e48d888141231a86b158686f0eb5c2d1a29da7d6))
* **watcher:** the local queue takes issues from any tracker providers.issueMap names ([#2248](https://github.com/CedarLoom/cedarloom/issues/2248)) ([525d935](https://github.com/CedarLoom/cedarloom/commit/525d9357a901a3042f9670a9ad478134597a82f8))


### Bug fixes

* **app:** Inbox fits 1280 px, Health tiles show a kept overview's age, JSON editor fallback, outside queue issues by reference ([#2311](https://github.com/CedarLoom/cedarloom/issues/2311)) ([d4afbaf](https://github.com/CedarLoom/cedarloom/commit/d4afbafe3a7eecb3741a6369089d65761bb50a91))
* **ci:** check.mjs lets a step's output drain before it exits, so a failed job shows its failing test ([#2152](https://github.com/CedarLoom/cedarloom/issues/2152)) ([b8f2f3f](https://github.com/CedarLoom/cedarloom/commit/b8f2f3f9bb41f91c9f0176f2c0ed8dc906f79e60))
* **cli:** doctor checks rulesets only where the watcher polls, and names the fix for a repository its host does not find ([#2279](https://github.com/CedarLoom/cedarloom/issues/2279)) ([f98337f](https://github.com/CedarLoom/cedarloom/commit/f98337fbd33d65c8a479e1c7ed84ddd92ec69901))
* **cli:** update moves the plugins with the new command's steps, and moves a hand-added skills marketplace in any declared form ([#2157](https://github.com/CedarLoom/cedarloom/issues/2157)) ([7ebfd23](https://github.com/CedarLoom/cedarloom/commit/7ebfd23e815af1d444d52134de90ce263522c16b))
* **colab:** keep the OpenCode key file present when down ([#2211](https://github.com/CedarLoom/cedarloom/issues/2211)) ([f94ba19](https://github.com/CedarLoom/cedarloom/commit/f94ba19d83abe25933ecdfc3e53096d98af3b950))
* **config:** config show and config compare name each level a per-level model map sets ([#2170](https://github.com/CedarLoom/cedarloom/issues/2170)) ([1232b20](https://github.com/CedarLoom/cedarloom/commit/1232b20b22676a9adf3b5415d0baabf7e9d3d813))
* **test:** the per-level model map test sets a build model other than the default ([#2233](https://github.com/CedarLoom/cedarloom/issues/2233)) ([34ca1c1](https://github.com/CedarLoom/cedarloom/commit/34ca1c1460ff87dec57661dbb14bae6198297e60))
* **watcher:** a usage limit holds only the account a run hit it on ([#2242](https://github.com/CedarLoom/cedarloom/issues/2242)) ([1716aed](https://github.com/CedarLoom/cedarloom/commit/1716aed30e13dd7dea11a87167556e31fb553726))


### Documentation

* write down the CI deviations from the shared checklist ([#2243](https://github.com/CedarLoom/cedarloom/issues/2243)) ([c44fdd0](https://github.com/CedarLoom/cedarloom/commit/c44fdd0f7f9512a98ce3d847c07a2adeaf9ce34a))

## [0.53.0](https://github.com/CedarLoom/cedarloom/compare/v0.52.0...v0.53.0) (2026-12-18)


### Features

* **cli:** ship the capability list in @cedarloom/cli ([#2183](https://github.com/CedarLoom/cedarloom/issues/2183)) ([b065ca1](https://github.com/CedarLoom/cedarloom/commit/b065ca1f70fefa6262135d9e84b572d691509472))
* **watcher:** flow runs run parallel branches and fanOut targets side by side, each in a worktree of its own ([#2153](https://github.com/CedarLoom/cedarloom/issues/2153)) ([c1f81a3](https://github.com/CedarLoom/cedarloom/commit/c1f81a3f30788777af3efa04ca8014fa10bcc6e5))

## [0.52.0](https://github.com/CedarLoom/cedarloom/compare/v0.51.0...v0.52.0) (2026-12-18)


### ⚠ BREAKING CHANGES

* **plugin:** require cedarloom-skills ~0.6.0, and fail CI while the skills range excludes the latest skills release ([#2140](https://github.com/CedarLoom/cedarloom/issues/2140))

### Features

* **extensions:** the approved catalog pins cswap v0.2.1 and ponytail v0.2.2 ([#2138](https://github.com/CedarLoom/cedarloom/issues/2138)) ([9f92ec7](https://github.com/CedarLoom/cedarloom/commit/9f92ec700653b9e2a8ac032c238cffe7fdcd5141))
* **ui:** add /triggers view linked from /flows ([#2113](https://github.com/CedarLoom/cedarloom/issues/2113)) ([8f9b2d6](https://github.com/CedarLoom/cedarloom/commit/8f9b2d60d844d5e6894f850b61fad59902c1a784))
* **watcher:** flow runs open their pull request and wait on its checks and reviews, and a ready issue starts a flow run ([#2144](https://github.com/CedarLoom/cedarloom/issues/2144)) ([6ada860](https://github.com/CedarLoom/cedarloom/commit/6ada860f71b15d6d2d46e0796e616f50c3967f2a))
* **watcher:** flow runs start on the template flow.select picks, and a build's sensitive changes or a tighter pick escalate the run ([#2148](https://github.com/CedarLoom/cedarloom/issues/2148)) ([9cbcf3f](https://github.com/CedarLoom/cedarloom/commit/9cbcf3fc792d9b216c5b599c7263855d303a6b00))


### Bug fixes

* **app:** the palette shows an update's answer while the app restarts ([#2136](https://github.com/CedarLoom/cedarloom/issues/2136)) ([534b6c2](https://github.com/CedarLoom/cedarloom/commit/534b6c24a38bd7482cf841168b58201d1a04097c))
* **cli:** cedarloom update moves a cedarloom marketplace declared at an earlier release tag to the new release ([#2147](https://github.com/CedarLoom/cedarloom/issues/2147)) ([cc656ab](https://github.com/CedarLoom/cedarloom/commit/cc656ab771aa112532511d89c91d1885391f9ec4))
* **cli:** cedarloom update moves the skills marketplace to the pinned release, and doctor and status name a plugin that fails to load ([#2143](https://github.com/CedarLoom/cedarloom/issues/2143)) ([89a3e6f](https://github.com/CedarLoom/cedarloom/commit/89a3e6f105d06f34384ff01808f266c6b08d8583))
* **plugin:** require cedarloom-skills ~0.6.0, and fail CI while the skills range excludes the latest skills release ([#2140](https://github.com/CedarLoom/cedarloom/issues/2140)) ([edda23e](https://github.com/CedarLoom/cedarloom/commit/edda23e5902c9db3bdaf6a01e6f7da7b506a76a9))
* **release:** create each Release with the design-tokens tarball attached ([#2146](https://github.com/CedarLoom/cedarloom/issues/2146)) ([79099b9](https://github.com/CedarLoom/cedarloom/commit/79099b9bafa48118533f550b031323b36df7447c))

## [0.51.0](https://github.com/CedarLoom/cedarloom/compare/v0.50.0...v0.51.0) (2026-12-18)


### Features

* **brand:** attach @cedarloom/design-tokens to each release, with the logos and capabilities.json ([#2129](https://github.com/CedarLoom/cedarloom/issues/2129)) ([47d0343](https://github.com/CedarLoom/cedarloom/commit/47d0343aa11821d443255f9d8942c4e451df261c))
* **monitor:** kaizen reports an addressed rate per review bot ([#2107](https://github.com/CedarLoom/cedarloom/issues/2107)) ([5f177a6](https://github.com/CedarLoom/cedarloom/commit/5f177a640510d670b61e55686c016d240ca9a8f5))
* **watcher:** flow runs pass behavior-free the commit their worktree started at ([#2137](https://github.com/CedarLoom/cedarloom/issues/2137)) ([9050886](https://github.com/CedarLoom/cedarloom/commit/9050886a78811a04cb5f3e2c063431cf013d3a2b))


### Bug fixes

* **app:** every update action restarts the app at the new version, like Update CedarLoom ([#2130](https://github.com/CedarLoom/cedarloom/issues/2130)) ([28f16d3](https://github.com/CedarLoom/cedarloom/commit/28f16d34cc544ea8ad324dda4a8a0aaee897dbc2))

## [0.50.0](https://github.com/CedarLoom/cedarloom/compare/v0.49.0...v0.50.0) (2026-12-18)


### ⚠ BREAKING CHANGES

* **colab:** routine work runs a local OpenCode worker on a Colab model server, and the colab session provider is gone ([#2077](https://github.com/CedarLoom/cedarloom/issues/2077))
* **app:** add /api/triggers routes and remove schedules from Agents ([#2103](https://github.com/CedarLoom/cedarloom/issues/2103))

### Features

* **app:** add /api/triggers routes and remove schedules from Agents ([#2103](https://github.com/CedarLoom/cedarloom/issues/2103)) ([cad9219](https://github.com/CedarLoom/cedarloom/commit/cad92195608f2fbde71723655a97f6c32675d830))
* **app:** an Accounts page shows each agent's accounts as its provider reads them now, with extensions' header, section and row slots ([#2111](https://github.com/CedarLoom/cedarloom/issues/2111)) ([41bf5a2](https://github.com/CedarLoom/cedarloom/commit/41bf5a21a84b3b52a7d1de91f0a1a1228510917a))
* **cli:** cedarloom capabilities --json names the GitHub host CedarLoom links to ([#2115](https://github.com/CedarLoom/cedarloom/issues/2115)) ([029eca4](https://github.com/CedarLoom/cedarloom/commit/029eca458e600757b3b5b4687b99222f9ed0345d))
* **colab:** routine work runs a local OpenCode worker on a Colab model server, and the colab session provider is gone ([#2077](https://github.com/CedarLoom/cedarloom/issues/2077)) ([67e4153](https://github.com/CedarLoom/cedarloom/commit/67e4153cc4fa7d1456e05d9a0894489e49fa1445))
* **extensions:** a long-running action runs to its declared timeout, reports progress and takes replies on stdin ([#2122](https://github.com/CedarLoom/cedarloom/issues/2122)) ([b2d84c8](https://github.com/CedarLoom/cedarloom/commit/b2d84c84c5940db3f2f556ce0dd6ce60f1c995d4))
* **monitor:** record a fix after merge and report fixedAfterRate ([#2102](https://github.com/CedarLoom/cedarloom/issues/2102)) ([718d725](https://github.com/CedarLoom/cedarloom/commit/718d725cc4139c73d47744bce509375a0b18c45e))
* **watcher:** flow runs run agent steps, each in a worker started in the run's worktree ([#2127](https://github.com/CedarLoom/cedarloom/issues/2127)) ([d6e2da9](https://github.com/CedarLoom/cedarloom/commit/d6e2da9923e77f117d1200abc1d70a4009fec88a))


### Bug fixes

* **app:** a tab whose CSRF value the server refuses reads it again in place, so a second tab keeps working after a restart ([#2093](https://github.com/CedarLoom/cedarloom/issues/2093)) ([167e6df](https://github.com/CedarLoom/cedarloom/commit/167e6df72ca6565cbaeb3a38d56cafe7bf5295b4))
* **app:** Home's thresholds come from config show alone, and the contract check takes a schema default for an annotation ([#2108](https://github.com/CedarLoom/cedarloom/issues/2108)) ([2dc938e](https://github.com/CedarLoom/cedarloom/commit/2dc938ea72794acc3f5fc6140ff57a9c034dd899))
* **cli:** cedarloom finds and runs .cmd programs such as npm.cmd on Windows ([#2106](https://github.com/CedarLoom/cedarloom/issues/2106)) ([9b9ba33](https://github.com/CedarLoom/cedarloom/commit/9b9ba33d2377dcb2ab90b3e0537f8772669c3516))
* **colab:** a stop that lands as the model server answers or as the watcher spawns its start still stops the session ([#2128](https://github.com/CedarLoom/cedarloom/issues/2128)) ([b22e9c9](https://github.com/CedarLoom/cedarloom/commit/b22e9c9c737f9ac23aebf050149c250332f7454d))
* **contract:** derive the contract version at release so parallel pull requests do not collide on it ([#2112](https://github.com/CedarLoom/cedarloom/issues/2112)) ([db96718](https://github.com/CedarLoom/cedarloom/commit/db96718f677cc14dddf8a8d51d19c4b1da7f52e1))
* **watcher:** drop a deleted repository from the watcher's state in the poll that fails to read it ([#2120](https://github.com/CedarLoom/cedarloom/issues/2120)) ([59c8329](https://github.com/CedarLoom/cedarloom/commit/59c83297381d399c245a8f0988410513c005f1ae))

## [0.49.0](https://github.com/CedarLoom/cedarloom/compare/v0.48.0...v0.49.0) (2026-12-18)


### ⚠ BREAKING CHANGES

* **cli:** the app's readers generate the JSON contract's schemas, at contract 2.0 ([#2065](https://github.com/CedarLoom/cedarloom/issues/2065))
* **watcher:** a take stops the worker and the poll actions it lands between ([#1880](https://github.com/CedarLoom/cedarloom/issues/1880))
* **extensions:** an ext step's check reads its input from a private file, not from its arguments ([#2003](https://github.com/CedarLoom/cedarloom/issues/2003))
* **cli:** one exit rule for --json reads that warn ([#1983](https://github.com/CedarLoom/cedarloom/issues/1983))

### Features

* **app:** the app reads cedarloom at its own version, and Update CedarLoom brings both to it ([#2056](https://github.com/CedarLoom/cedarloom/issues/2056)) ([782cc4a](https://github.com/CedarLoom/cedarloom/commit/782cc4a673dbf00cd11f5b98837d5e28c3173b26))
* **app:** Update CedarLoom restarts the app at the new version, and the page reconnects with its session ([#2085](https://github.com/CedarLoom/cedarloom/issues/2085)) ([8a36393](https://github.com/CedarLoom/cedarloom/commit/8a363937cbf39e7a48bdbeeb3d8bdd9ee048faed))
* **cli:** add cedarloom triggers list, enable, disable, run and test ([#2096](https://github.com/CedarLoom/cedarloom/issues/2096)) ([d2dbda3](https://github.com/CedarLoom/cedarloom/commit/d2dbda3fd1a05afe85746287a523c98c1c05d677))
* **cli:** cedarloom accounts prints each agent's accounts as its accounts provider reads them now ([#2092](https://github.com/CedarLoom/cedarloom/issues/2092)) ([263cb85](https://github.com/CedarLoom/cedarloom/commit/263cb85283f2906ecdbca7978a81d6bea073f7d1))
* **cli:** the app's readers generate the JSON contract's schemas, at contract 2.0 ([#2065](https://github.com/CedarLoom/cedarloom/issues/2065)) ([f257246](https://github.com/CedarLoom/cedarloom/commit/f2572463e47f69360061470208ed269271d6edf4))
* **cli:** the JSON contract lists the flow command documents, and flow catalog lists what a step can name ([#2037](https://github.com/CedarLoom/cedarloom/issues/2037)) ([08176f1](https://github.com/CedarLoom/cedarloom/commit/08176f111bad4f28b6d2408b234a70a2cb61aaa3))
* **config:** the app's Home thresholds are user settings with defaults ([#2057](https://github.com/CedarLoom/cedarloom/issues/2057)) ([ac959e0](https://github.com/CedarLoom/cedarloom/commit/ac959e08aeeeec484fdaa37c8ffd95c81f15370b))
* **core:** a flow run resumes from its journal, replaying the steps it completed and running the rest ([#2083](https://github.com/CedarLoom/cedarloom/issues/2083)) ([91216af](https://github.com/CedarLoom/cedarloom/commit/91216af3a1a0d4b5912d03fbc59a2f94aafa1d04))
* **core:** declarative flow triggers validate against the provider's events and merge layer by layer, the project config only narrowing ([#2072](https://github.com/CedarLoom/cedarloom/issues/2072)) ([edeb200](https://github.com/CedarLoom/cedarloom/commit/edeb200bc78234a858a72c189e1e11c5b1d7bfcf))
* **core:** flow.select rules pick a run's flow template, a project rule only tightening the owner's pick ([#2079](https://github.com/CedarLoom/cedarloom/issues/2079)) ([7e28a01](https://github.com/CedarLoom/cedarloom/commit/7e28a019fbcd7f2a594ae94be70949164b6404c0))
* **core:** run.started records its flow trigger, event key and chain depth, and an atomic store starts each trigger event once ([#2058](https://github.com/CedarLoom/cedarloom/issues/2058)) ([44922b6](https://github.com/CedarLoom/cedarloom/commit/44922b6e82e366fa7b313448a22f0400578e4a32))
* **extensions:** scheduled refreshes of extension views ([#2004](https://github.com/CedarLoom/cedarloom/issues/2004)) ([4489c58](https://github.com/CedarLoom/cedarloom/commit/4489c585daee3161b660447a45136ca2ee829c2f))
* **extensions:** the approved catalog pins ponytail v0.2.0 and cswap v0.1.0 ([#2064](https://github.com/CedarLoom/cedarloom/issues/2064)) ([c0fb9ce](https://github.com/CedarLoom/cedarloom/commit/c0fb9ceecdcff151d82d78d6fdb15a4d2b98b87a))
* **proposals:** a dismissal names its type, and a proposal dismissed as fixed or wrong opens again on recurrence ([#2091](https://github.com/CedarLoom/cedarloom/issues/2091)) ([f0c065c](https://github.com/CedarLoom/cedarloom/commit/f0c065c4c4dd9a42b5305e1d58dcfcd8ae517924))
* **providers:** providers declare the trigger events they report, and providers.issueMap maps tracker keys to repositories ([#2038](https://github.com/CedarLoom/cedarloom/issues/2038)) ([a141528](https://github.com/CedarLoom/cedarloom/commit/a141528409b69257f3c5e39c8ca6c0364e23909f))
* **providers:** session providers start a worker in a worktree their caller made (start --worktree) ([#2110](https://github.com/CedarLoom/cedarloom/issues/2110)) ([5515de2](https://github.com/CedarLoom/cedarloom/commit/5515de2a79c3170fbb6797d6d55123168fca717b))
* the app moves into app/ and releases at the plugin's version ([afc5106](https://github.com/CedarLoom/cedarloom/commit/afc5106df8aad3b7ed6ff0aa5bcebf64584481cc))
* **ui:** answer an owner question from the Steps view ([#2066](https://github.com/CedarLoom/cedarloom/issues/2066)) ([6b6913c](https://github.com/CedarLoom/cedarloom/commit/6b6913cc27e4d1a3664102eb7776c60bd87063f2))
* **ui:** approved extensions mount their slot views, actions and settings on Home, the Board toolbar, a task and Settings ([#2097](https://github.com/CedarLoom/cedarloom/issues/2097)) ([f382a40](https://github.com/CedarLoom/cedarloom/commit/f382a40156d7339ead100a72d80f11171be9b66e))
* **ui:** list the Projects page's projects in the command palette ([#2082](https://github.com/CedarLoom/cedarloom/issues/2082)) ([131ef1c](https://github.com/CedarLoom/cedarloom/commit/131ef1c8b930e7810653352f81b1367fc4c50c16))
* **ui:** Plugins lists the skills, hooks, rules and extensions CedarLoom adds to the agents ([#2081](https://github.com/CedarLoom/cedarloom/issues/2081)) ([46fba90](https://github.com/CedarLoom/cedarloom/commit/46fba900b88c3c635fec2664d6f77daf4e8f631d))
* **watcher:** a flow runner runs a template's script, gate and terminal steps across polls in a worktree of its own ([#2099](https://github.com/CedarLoom/cedarloom/issues/2099)) ([3cbde94](https://github.com/CedarLoom/cedarloom/commit/3cbde9418551ddd4dbe980e84545f2385b026049))
* **watcher:** a take stops the worker and the poll actions it lands between ([#1880](https://github.com/CedarLoom/cedarloom/issues/1880)) ([35d47cc](https://github.com/CedarLoom/cedarloom/commit/35d47cc6aebf174ccd32e96d5180aa085caaff86))
* **watcher:** ended events name subagent token types and flag a model mismatch ([#2098](https://github.com/CedarLoom/cedarloom/issues/2098)) ([331094e](https://github.com/CedarLoom/cedarloom/commit/331094e2f0114421f401ef71b08bceabb7c31ee3))
* **watcher:** snapshotWorktree and verifyWriteAccess detect a read-only flow step's worktree changes ([#2054](https://github.com/CedarLoom/cedarloom/issues/2054)) ([6cf21cf](https://github.com/CedarLoom/cedarloom/commit/6cf21cf9f1af6e2c6fed4f1191c17d8387621c86))
* **workflow:** a git-bisect static script finds the first commit that fails the gate.before checks ([#2067](https://github.com/CedarLoom/cedarloom/issues/2067)) ([af8722d](https://github.com/CedarLoom/cedarloom/commit/af8722d0b13f74598c60d170776f56f2e1a0a2ab))
* **workflow:** a verdict records the findings a reviewer raised beside those the session took ([#2094](https://github.com/CedarLoom/cedarloom/issues/2094)) ([2b82cb9](https://github.com/CedarLoom/cedarloom/commit/2b82cb9a18a81fa03a3b02e8a24b7970427b996e))


### Bug fixes

* **cli:** one exit rule for --json reads that warn ([#1983](https://github.com/CedarLoom/cedarloom/issues/1983)) ([54cd8ec](https://github.com/CedarLoom/cedarloom/commit/54cd8ec0bb48cad0e1dc165ebc83f581f3841ea1))
* **cli:** raise JSON contract to 2.4 after [#2096](https://github.com/CedarLoom/cedarloom/issues/2096) bump collision ([#2109](https://github.com/CedarLoom/cedarloom/issues/2109)) ([a791a36](https://github.com/CedarLoom/cedarloom/commit/a791a36c72e2f14b41e046163a68ef00f136398e))
* **cli:** update installs the app version that reads the installed command ([#1984](https://github.com/CedarLoom/cedarloom/issues/1984)) ([0fd1921](https://github.com/CedarLoom/cedarloom/commit/0fd19217ba5a7a96819408209c34f9f0308c127c))
* **colab:** Colab sessions try the cheaper A100 before an H100 ([#2063](https://github.com/CedarLoom/cedarloom/issues/2063)) ([201e9f9](https://github.com/CedarLoom/cedarloom/commit/201e9f92927ae4c45bc287f2c934f538d4a83456))
* **core:** agent text embeds no image from an outside host ([#2084](https://github.com/CedarLoom/cedarloom/issues/2084)) ([cc9adb3](https://github.com/CedarLoom/cedarloom/commit/cc9adb3de22e0031281cab34a393476f0c3d6263))
* **core:** freshness leaves lockfile lines out of the recheck share ([#2076](https://github.com/CedarLoom/cedarloom/issues/2076)) ([aa83891](https://github.com/CedarLoom/cedarloom/commit/aa8389118e816de18872926271a3664ff72ac760))
* **core:** no fence below a line that starts with &lt; counts as code in agent text, and a byte-order mark or U+2028 hides no image ([#2095](https://github.com/CedarLoom/cedarloom/issues/2095)) ([03b431a](https://github.com/CedarLoom/cedarloom/commit/03b431af33903ad5437418e395e1e866670de29f))
* **extensions:** an ext step's check reads its input from a private file, not from its arguments ([#2003](https://github.com/CedarLoom/cedarloom/issues/2003)) ([12b5668](https://github.com/CedarLoom/cedarloom/commit/12b566812bb167b19e9b7123ca4e2f902111924c))
* **extensions:** keep any view output a run accepts, and order refreshes by their last start ([#2006](https://github.com/CedarLoom/cedarloom/issues/2006)) ([2331782](https://github.com/CedarLoom/cedarloom/commit/2331782ec5880dd181a3c0e5ecc24f55b6e1bbc6))
* **watcher:** a worker without a sandbox voids owner gate approvals after its job record is cleaned up ([#2002](https://github.com/CedarLoom/cedarloom/issues/2002)) ([e7063ae](https://github.com/CedarLoom/cedarloom/commit/e7063ae0f8138c9c7099fda211548c24bf5b5cb5))
* **watcher:** an approved head held by review threads is decided again once they are resolved ([#2001](https://github.com/CedarLoom/cedarloom/issues/2001)) ([f4a441e](https://github.com/CedarLoom/cedarloom/commit/f4a441ed0530d4a2106c5cfe7bc32f1e274a458f))
* **watcher:** the merge gate holds a change to package.json scripts or pnpm settings for the owner ([#2086](https://github.com/CedarLoom/cedarloom/issues/2086)) ([61c6b67](https://github.com/CedarLoom/cedarloom/commit/61c6b6734f0490bbc1885889e6af92b11b76b024))
* **workflow:** a duplicate review finding keeps its highest severity ([#2068](https://github.com/CedarLoom/cedarloom/issues/2068)) ([a4966c3](https://github.com/CedarLoom/cedarloom/commit/a4966c3779ad732aaf6922bc602bbf52b30ccacf))


### Documentation

* the app came in as one commit ([#2036](https://github.com/CedarLoom/cedarloom/issues/2036)) ([52a9383](https://github.com/CedarLoom/cedarloom/commit/52a93830d6a4a6a57d476cd79cd83d4cf522690f))

## [0.48.0](https://github.com/CedarLoom/cedarloom/compare/v0.47.0...v0.48.0) (2026-12-17)


### Features

* **cli:** the JSON contract lists the run show artifacts the app reads, at 1.3 ([#1965](https://github.com/CedarLoom/cedarloom/issues/1965)) ([1d0b87a](https://github.com/CedarLoom/cedarloom/commit/1d0b87a2fe9670c1de094bfaf077de2940385a40))


### Bug fixes

* **bench:** a user suite creates the user config folder readable by its owner alone ([#1979](https://github.com/CedarLoom/cedarloom/issues/1979)) ([6d270f3](https://github.com/CedarLoom/cedarloom/commit/6d270f3b836a7f8380c83c4580cb987757f32b7e))
* **cli:** artifact ids follow one pattern in the plugin and the app ([#1976](https://github.com/CedarLoom/cedarloom/issues/1976)) ([44065fd](https://github.com/CedarLoom/cedarloom/commit/44065fd8ebad52bba61189a040c177bcfa00ce5c))
* **cli:** status --json exits 0 when it only has warnings ([#1975](https://github.com/CedarLoom/cedarloom/issues/1975)) ([291810c](https://github.com/CedarLoom/cedarloom/commit/291810c7fc45803361e170418f0301dd005e3c8f))
* **cli:** update updates the app while a newer release waits for npm ([#1974](https://github.com/CedarLoom/cedarloom/issues/1974)) ([ca8c19a](https://github.com/CedarLoom/cedarloom/commit/ca8c19aa7ee5fb51f026c830049b7f35ac38c590))
* **rules:** a comment the user dictates counts as theirs, not as agent text ([#1981](https://github.com/CedarLoom/cedarloom/issues/1981)) ([5373068](https://github.com/CedarLoom/cedarloom/commit/53730680c292fc9e628518b71fbb603b6c3de19a))
* **watcher:** no CI-red follow-up for a run superseded on the same head ([#1972](https://github.com/CedarLoom/cedarloom/issues/1972)) ([36cc52d](https://github.com/CedarLoom/cedarloom/commit/36cc52db5b08b747f64658f1e0c3e3c0851aa2a3))
* **workflow:** a review candidate whose model agy no longer lists hands over instead of refusing the call ([#1980](https://github.com/CedarLoom/cedarloom/issues/1980)) ([6db9a6f](https://github.com/CedarLoom/cedarloom/commit/6db9a6f49c35eff1663a412c4e8d838303cda986))
* **workflow:** a reviewer whose model its agent does not offer hands over to the next candidate ([#1969](https://github.com/CedarLoom/cedarloom/issues/1969)) ([faecd16](https://github.com/CedarLoom/cedarloom/commit/faecd16e8cb2fe1a918034caf47b3fb522126299))

## [0.47.0](https://github.com/CedarLoom/cedarloom/compare/v0.46.0...v0.47.0) (2026-12-17)


### ⚠ BREAKING CHANGES

* **setup:** setup runs as a guided sequence that branches on answers ([#1934](https://github.com/CedarLoom/cedarloom/issues/1934))
* **skills:** bump @cedarloom/skills to 0.5.0 (cedarloom-skills plugin) ([#1935](https://github.com/CedarLoom/cedarloom/issues/1935))
* **workflow:** watcher workers leave the review to the green head ([#1921](https://github.com/CedarLoom/cedarloom/issues/1921))
* **skills:** bump @cedarloom/skills to 0.3.0 (cl plugin and shape) ([#1904](https://github.com/CedarLoom/cedarloom/issues/1904))

### Features

* **cli:** capabilities --json names the JSON contract version, with a schema per document readers parse ([#1943](https://github.com/CedarLoom/cedarloom/issues/1943)) ([7ed12b5](https://github.com/CedarLoom/cedarloom/commit/7ed12b5af4ec4382ee276ed7a2eb7691d06da2a5))
* **cli:** cedarloom gate approve|reject resolves the owner gate of a task's pull request ([#1929](https://github.com/CedarLoom/cedarloom/issues/1929)) ([9b30148](https://github.com/CedarLoom/cedarloom/commit/9b30148c13037543850abba5ddd28168701a1cf7))
* **cli:** cedarloom run list and run artifact read the run journals for other tools ([#1926](https://github.com/CedarLoom/cedarloom/issues/1926)) ([c3aa3cd](https://github.com/CedarLoom/cedarloom/commit/c3aa3cd54dfab2be4c4c2af91edd6e8438f47bd9))
* **cli:** cedarloom update also updates a globally installed @cedarloom/app ([#1947](https://github.com/CedarLoom/cedarloom/issues/1947)) ([d13bb8f](https://github.com/CedarLoom/cedarloom/commit/d13bb8f74f7082f8ee40243521174aedb4c5efd3))
* **cli:** run show and run list mark each verdict current or stale at the pull request head ([#1930](https://github.com/CedarLoom/cedarloom/issues/1930)) ([e4fabb8](https://github.com/CedarLoom/cedarloom/commit/e4fabb8737696a1854d32194874c4db827a94d13))
* **cli:** the JSON contract covers cedarloom run list --json, at 1.1 ([#1949](https://github.com/CedarLoom/cedarloom/issues/1949)) ([ee9bcbd](https://github.com/CedarLoom/cedarloom/commit/ee9bcbdf1ddb4af92244f760e296dba69c1d50e9))
* **cli:** the JSON contract lists the run list and run show fields the app reads, at 1.2 ([#1952](https://github.com/CedarLoom/cedarloom/issues/1952)) ([3645354](https://github.com/CedarLoom/cedarloom/commit/36453547f4f33f96cc8b7857fe84ee30370bf595))
* **rules:** a local rules file per repository, for every agent ([#1925](https://github.com/CedarLoom/cedarloom/issues/1925)) ([1e8bff9](https://github.com/CedarLoom/cedarloom/commit/1e8bff9268112569e33f15084647ae0718ca2b62))
* **session:** the terminal session provider runs its worker in srt on Linux ([#1905](https://github.com/CedarLoom/cedarloom/issues/1905)) ([5c65ede](https://github.com/CedarLoom/cedarloom/commit/5c65ede9a9d3db340754c14f092ea8875a8aed7a))
* **setup:** a detect script reports what the machine and repository have, with install commands ([#1919](https://github.com/CedarLoom/cedarloom/issues/1919)) ([0a8fdf3](https://github.com/CedarLoom/cedarloom/commit/0a8fdf328f8d49fd9b5d2d924b54da2253c4ca16))
* **setup:** setup runs as a guided sequence that branches on answers ([#1934](https://github.com/CedarLoom/cedarloom/issues/1934)) ([5a589dd](https://github.com/CedarLoom/cedarloom/commit/5a589dda7a505e960b76fc94db35dd5d28d57b9f))
* **skills:** bump @cedarloom/skills to 0.3.0 (cl plugin and shape) ([#1904](https://github.com/CedarLoom/cedarloom/issues/1904)) ([512708d](https://github.com/CedarLoom/cedarloom/commit/512708df3b8802b0632de6f2a6c74713a3b1eb8c))
* **skills:** bump @cedarloom/skills to 0.5.0 (cedarloom-skills plugin) ([#1935](https://github.com/CedarLoom/cedarloom/issues/1935)) ([68266ee](https://github.com/CedarLoom/cedarloom/commit/68266ee24cce2bc3282cebf48ed3d22d35fb5256))
* **skills:** use cl prefix in OpenCode hook, agent notes, and host-limit docs ([#1913](https://github.com/CedarLoom/cedarloom/issues/1913)) ([9016720](https://github.com/CedarLoom/cedarloom/commit/901672080b0e3df5bb10d0bc1b3c045f3023322c))
* **watcher:** a green pull request head without valid verdicts gets a review follow-up ([#1900](https://github.com/CedarLoom/cedarloom/issues/1900)) ([c79ad53](https://github.com/CedarLoom/cedarloom/commit/c79ad5397ba47b6a7f412465f3c14efc25e189da))
* **watcher:** a merge held for the owner at grade high opens an owner gate on its head in the run journal ([#1922](https://github.com/CedarLoom/cedarloom/issues/1922)) ([1a6fce7](https://github.com/CedarLoom/cedarloom/commit/1a6fce77fe29fba676511a270c987c6507132658))
* **watcher:** a review follow-up ends as soon as its head moves ([#1911](https://github.com/CedarLoom/cedarloom/issues/1911)) ([7b391c8](https://github.com/CedarLoom/cedarloom/commit/7b391c8e87795c9201a6a25c27e6f3362e81d487))
* **watcher:** a run records the gate log and the merge risk lines as artifacts ([#1932](https://github.com/CedarLoom/cedarloom/issues/1932)) ([f610798](https://github.com/CedarLoom/cedarloom/commit/f610798ae7e19874a6606427ef6a2d494a7152de))
* **watcher:** an elevated or critical pull request merges only with valid verdicts for its head ([#1912](https://github.com/CedarLoom/cedarloom/issues/1912)) ([9ff93b6](https://github.com/CedarLoom/cedarloom/commit/9ff93b6657c97b9ae1ddac97b2e491b2a1b393d0))
* **watcher:** the watcher's fix of a red default branch merges once its critical review passes ([#1956](https://github.com/CedarLoom/cedarloom/issues/1956)) ([816235f](https://github.com/CedarLoom/cedarloom/commit/816235f6ea5c5a0719348e4b4aedbfc713921bcb))
* **workflow:** cedarloom flow show lists each extension check at the flow points and whether ext run would start it ([#1901](https://github.com/CedarLoom/cedarloom/issues/1901)) ([eae5ac0](https://github.com/CedarLoom/cedarloom/commit/eae5ac0dabcbb1b0e45db396e49158bd72ac38e1))
* **workflow:** watcher workers leave the review to the green head ([#1921](https://github.com/CedarLoom/cedarloom/issues/1921)) ([11dbfbc](https://github.com/CedarLoom/cedarloom/commit/11dbfbcaf045ccc022f7e4674dc9f84e78a34c65))


### Bug fixes

* **ci:** the Node.js 22 plugin tests strip each TypeScript file once per run ([#1931](https://github.com/CedarLoom/cedarloom/issues/1931)) ([d6d82a5](https://github.com/CedarLoom/cedarloom/commit/d6d82a57a45b93aa6864952e3f5df2a3a7da9cf3))
* **cli:** a new user config is created readable by its owner alone ([#1928](https://github.com/CedarLoom/cedarloom/issues/1928)) ([cca4d0b](https://github.com/CedarLoom/cedarloom/commit/cca4d0b164139df227f97a5871189d0b6f54cd0e))
* **cli:** a rewritten user config keeps the mode of the file it replaces ([#1918](https://github.com/CedarLoom/cedarloom/issues/1918)) ([d3ac898](https://github.com/CedarLoom/cedarloom/commit/d3ac898e4bd6c128fbe12466fffe84ecb1f04cbf))
* **cli:** run list and run show give run times in UTC ([#1959](https://github.com/CedarLoom/cedarloom/issues/1959)) ([e9120a6](https://github.com/CedarLoom/cedarloom/commit/e9120a62e1feb22ede66e2d436c534103c22f191))
* **models:** the DeepSeek provider sends deepseek-flash, the current V4.1 Flash id ([#1917](https://github.com/CedarLoom/cedarloom/issues/1917)) ([8a5aba5](https://github.com/CedarLoom/cedarloom/commit/8a5aba5464d8973a8b4366cd7145eac23d07e74e))
* **watcher:** a follow-up counts no review text already answered ([#1941](https://github.com/CedarLoom/cedarloom/issues/1941)) ([2fa9ce6](https://github.com/CedarLoom/cedarloom/commit/2fa9ce60520874d748bb6bcb33d2821cd7fbf64e))


### Documentation

* **workflow:** a change is breaking only when a user's existing setup stops working ([#1920](https://github.com/CedarLoom/cedarloom/issues/1920)) ([62d1e02](https://github.com/CedarLoom/cedarloom/commit/62d1e028724ce4daef618882d5f78830e5287628))

## [0.46.0](https://github.com/CedarLoom/cedarloom/compare/v0.45.0...v0.46.0) (2026-12-17)


### ⚠ BREAKING CHANGES

* **watcher:** ready.before steps can hold a start, and followUp.redCi steps add context to a red-check follow-up ([#1894](https://github.com/CedarLoom/cedarloom/issues/1894))
* **models:** Antigravity grades list Claude models beside Gemini ([#1891](https://github.com/CedarLoom/cedarloom/issues/1891))

### Features

* **extensions:** add named UI contribution slots for built-in app pages ([#1893](https://github.com/CedarLoom/cedarloom/issues/1893)) ([9e0163f](https://github.com/CedarLoom/cedarloom/commit/9e0163fd66542944ff82508563197a6a6022e583))
* **extensions:** the approved catalog lists cswap ([#1895](https://github.com/CedarLoom/cedarloom/issues/1895)) ([3dadaf3](https://github.com/CedarLoom/cedarloom/commit/3dadaf3da2c02012369649d9787ad0815dc18ceb))
* **extensions:** the approved catalog lists ponytail ([#1890](https://github.com/CedarLoom/cedarloom/issues/1890)) ([f16f7f1](https://github.com/CedarLoom/cedarloom/commit/f16f7f1d8fe82cb769c93ceb4b0532b26ac7f56e))
* **kaizen:** measures count each flow point step's holds and run time, and --propose records fence-prune proposals ([#1897](https://github.com/CedarLoom/cedarloom/issues/1897)) ([3c6116b](https://github.com/CedarLoom/cedarloom/commit/3c6116b68498c183ecc1d7ae3b40389b6a904c1f))
* **models:** Antigravity grades list Claude models beside Gemini ([#1891](https://github.com/CedarLoom/cedarloom/issues/1891)) ([bb52b7e](https://github.com/CedarLoom/cedarloom/commit/bb52b7e51599887aff0db48bd3b64ab68df0ac3b))
* **watcher:** ready.before steps can hold a start, and followUp.redCi steps add context to a red-check follow-up ([#1894](https://github.com/CedarLoom/cedarloom/issues/1894)) ([b73e33e](https://github.com/CedarLoom/cedarloom/commit/b73e33e15f46f71b72885da6d2dc3b2ee45d0026))
* **watcher:** route routine jobs to Colab session provider with fallback and idle stop ([#1785](https://github.com/CedarLoom/cedarloom/issues/1785)) ([3ef6ea6](https://github.com/CedarLoom/cedarloom/commit/3ef6ea6ee3c2571524d56048ac9b64ecc0c7bc4b))
* **workflow:** ask open questions in one bulk text through docket ([#1883](https://github.com/CedarLoom/cedarloom/issues/1883)) ([d64c91f](https://github.com/CedarLoom/cedarloom/commit/d64c91f736a2f1020a270ea648abf9cc133804b9))
* **workflow:** pr.before steps can refuse a pull request ([#1888](https://github.com/CedarLoom/cedarloom/issues/1888)) ([7a45c8f](https://github.com/CedarLoom/cedarloom/commit/7a45c8f045c97e2892b1bc157af417b16c830b5b))


### Bug fixes

* **cli:** doctor caches only the checked fields of a Directory download ([#1882](https://github.com/CedarLoom/cedarloom/issues/1882)) ([e210a51](https://github.com/CedarLoom/cedarloom/commit/e210a512d4b093decf58d053ca5e162b315e715b))
* **review:** --skip also takes one candidate, so a handover keeps another reviewer on the same agent ([#1854](https://github.com/CedarLoom/cedarloom/issues/1854)) ([cc4d0d7](https://github.com/CedarLoom/cedarloom/commit/cc4d0d7fcccd77c3bad59b950a15c28537519304))

## [0.45.0](https://github.com/CedarLoom/cedarloom/compare/v0.44.0...v0.45.0) (2026-12-17)


### Features

* **cli:** emit structured config set targets on config compare rows ([#1798](https://github.com/CedarLoom/cedarloom/issues/1798)) ([d526361](https://github.com/CedarLoom/cedarloom/commit/d5263613822861e450938ad54367bcceb33ec093))
* **core:** a new head keeps its verdicts, asks for a recheck of its delta, or asks for a review ([#1884](https://github.com/CedarLoom/cedarloom/issues/1884)) ([ef16c5e](https://github.com/CedarLoom/cedarloom/commit/ef16c5e846cb59ecd5650ee2d27645594ad58803))
* **extensions:** row actions: an action acts on one row of a table view ([#1879](https://github.com/CedarLoom/cedarloom/issues/1879)) ([04d3731](https://github.com/CedarLoom/cedarloom/commit/04d373116bd38ab92a1050c546e044199e59a091))
* **sandbox:** mark container Antigravity workers experimental ([#1868](https://github.com/CedarLoom/cedarloom/issues/1868)) ([6b20ef0](https://github.com/CedarLoom/cedarloom/commit/6b20ef04aa8e042f7561c6368f48d9fb3e5daf03))
* **watcher:** merge.before steps can hold a merge, each with its own bypass setting ([#1881](https://github.com/CedarLoom/cedarloom/issues/1881)) ([1afc412](https://github.com/CedarLoom/cedarloom/commit/1afc4124b9637948a2c51d7cf67d7e99512ecfa4))
* **workflow:** review.before steps add context to every reviewer, and review.findings steps raise findings ([#1886](https://github.com/CedarLoom/cedarloom/issues/1886)) ([084b713](https://github.com/CedarLoom/cedarloom/commit/084b713173f2a5f7449914edd204c4df9c428467))


### Bug fixes

* **cli:** skip the hooks check of an agent the user config does not list ([#1857](https://github.com/CedarLoom/cedarloom/issues/1857)) ([1a7c72f](https://github.com/CedarLoom/cedarloom/commit/1a7c72f41a63594a87fa9e746f65c6de16a57a96))
* **workflow:** gate.mts judges committed, staged and working-tree changes ([#1869](https://github.com/CedarLoom/cedarloom/issues/1869)) ([7ec663b](https://github.com/CedarLoom/cedarloom/commit/7ec663b151f658b8791bb0487f0a959d4ef93d26))

## [0.44.0](https://github.com/CedarLoom/cedarloom/compare/v0.43.0...v0.44.0) (2026-12-17)


### ⚠ BREAKING CHANGES

* **core:** a flow template's writes ship only through a passing checks gate ([#1839](https://github.com/CedarLoom/cedarloom/issues/1839))
* **core:** a flow template's findings reach the gate only through a fix step ([#1843](https://github.com/CedarLoom/cedarloom/issues/1843))
* **core:** a project flow template's step models never rank below the owner's ([#1849](https://github.com/CedarLoom/cedarloom/issues/1849))
* **core:** a flow template's parallel step has at most one writing branch ([#1846](https://github.com/CedarLoom/cedarloom/issues/1846))
* **watcher:** record each job as a builtin/default run with review verdicts ([#1809](https://github.com/CedarLoom/cedarloom/issues/1809))
* **core:** append-only run journal replacing taken.json ([#1796](https://github.com/CedarLoom/cedarloom/issues/1796))
* **config:** hook points under flow.points, with preGate and regenerate moved there ([#1777](https://github.com/CedarLoom/cedarloom/issues/1777))
* **agents:** run OpenCode as the worker agent for open-weight models ([#1781](https://github.com/CedarLoom/cedarloom/issues/1781))
* **models:** default each role and grade by vendor guidance, monitor roles by their work ([#1782](https://github.com/CedarLoom/cedarloom/issues/1782))

### Features

* **agents:** run OpenCode as the worker agent for open-weight models ([#1781](https://github.com/CedarLoom/cedarloom/issues/1781)) ([02eeefa](https://github.com/CedarLoom/cedarloom/commit/02eeefa2cc9b1073cf976dce7c8ea7c521a2a77d))
* **cli:** cancel one watcher job without stopping the others ([#1808](https://github.com/CedarLoom/cedarloom/issues/1808)) ([166fb78](https://github.com/CedarLoom/cedarloom/commit/166fb787fbb60bce1dcaf646be1f10dded055ba3))
* **cli:** cedarloom flow lists, shows, checks and saves flow templates ([#1812](https://github.com/CedarLoom/cedarloom/issues/1812)) ([521278b](https://github.com/CedarLoom/cedarloom/commit/521278bd2ad1921add0e53bf1af3ae817e78f2e8))
* **cli:** cedarloom run show prints a run of the run journal ([#1811](https://github.com/CedarLoom/cedarloom/issues/1811)) ([99c12be](https://github.com/CedarLoom/cedarloom/commit/99c12bea8a39ad50689b81379684d50f1cd76303))
* **cli:** extension settings, action inputs and core batch fixes ([#1776](https://github.com/CedarLoom/cedarloom/issues/1776)) ([88fe6a0](https://github.com/CedarLoom/cedarloom/commit/88fe6a09aa8c35a7264c9bdd9133fae7ad982974))
* **config:** hook points under flow.points, with preGate and regenerate moved there ([#1777](https://github.com/CedarLoom/cedarloom/issues/1777)) ([e4800c8](https://github.com/CedarLoom/cedarloom/commit/e4800c84b330c7b9eeb2e17301a14a509ff0687a))
* **core:** add flow template schema, flow engine and step skill resolver ([#1805](https://github.com/CedarLoom/cedarloom/issues/1805)) ([bee2aad](https://github.com/CedarLoom/cedarloom/commit/bee2aad94634756164df9ce5b887e5884e24f637))
* **core:** append-only run journal replacing taken.json ([#1796](https://github.com/CedarLoom/cedarloom/issues/1796)) ([faec48c](https://github.com/CedarLoom/cedarloom/commit/faec48c3354b6d6637c5e801847242114498494c))
* **extensions:** add Slack owner-step answers extension ([#1795](https://github.com/CedarLoom/cedarloom/issues/1795)) ([9a2f67e](https://github.com/CedarLoom/cedarloom/commit/9a2f67ef2c5147bb06f6f65c1a71b29c853af0c4))
* **models:** default each role and grade by vendor guidance, monitor roles by their work ([#1782](https://github.com/CedarLoom/cedarloom/issues/1782)) ([692afde](https://github.com/CedarLoom/cedarloom/commit/692afdec18f7023ebcedc17ebde23ebdeec8d71d))
* **monitor:** usage scan counts container Antigravity sessions ([#1845](https://github.com/CedarLoom/cedarloom/issues/1845)) ([617113e](https://github.com/CedarLoom/cedarloom/commit/617113ed353b5710b9bf1b41400d94a1b1bb6a75))
* **sandbox:** Antigravity workers in the container sandboxes ([#1789](https://github.com/CedarLoom/cedarloom/issues/1789)) ([116ce08](https://github.com/CedarLoom/cedarloom/commit/116ce08d49155e5942fb2d9959357248a9a834fa))
* **sandbox:** podman and docker sandbox providers for Claude Code workers ([#1743](https://github.com/CedarLoom/cedarloom/issues/1743)) ([4cb83c0](https://github.com/CedarLoom/cedarloom/commit/4cb83c053ca24fe3eed0745c45589f67b3934b3a))
* **sandbox:** sandboxed workers push with short-lived GitHub App tokens ([#1810](https://github.com/CedarLoom/cedarloom/issues/1810)) ([6878636](https://github.com/CedarLoom/cedarloom/commit/6878636aadc6b45e788b95e9c34b1ec747f933d1))
* **session:** add experimental colab session provider ([#1780](https://github.com/CedarLoom/cedarloom/issues/1780)) ([445c42d](https://github.com/CedarLoom/cedarloom/commit/445c42d35e80bad2b411a38cc86dda4ddc0f8f15))
* **watcher:** a fix of a red default branch that passes its failed checks merges first ([#1823](https://github.com/CedarLoom/cedarloom/issues/1823)) ([dbd07da](https://github.com/CedarLoom/cedarloom/commit/dbd07dad81b999b7c2d657cb732b51d025097682))
* **watcher:** keep needs-owner pull requests green and conflict-free ([#1817](https://github.com/CedarLoom/cedarloom/issues/1817)) ([35f77ed](https://github.com/CedarLoom/cedarloom/commit/35f77edfe33283e889408d9f52fb503a26487aee))
* **watcher:** pick the model and account by room per hour until reset within the job's risk level ([#1772](https://github.com/CedarLoom/cedarloom/issues/1772)) ([fc70d35](https://github.com/CedarLoom/cedarloom/commit/fc70d352c6759c9ec1a932d864a63feb70f0d1ba))
* **watcher:** record each job as a builtin/default run with review verdicts ([#1809](https://github.com/CedarLoom/cedarloom/issues/1809)) ([7e9182d](https://github.com/CedarLoom/cedarloom/commit/7e9182d9fd2e57147dc78f5afe8c43fe46746243))
* **workflow:** builtin/shape and builtin/deliver flows with per-step model roles ([#1829](https://github.com/CedarLoom/cedarloom/issues/1829)) ([9592c9d](https://github.com/CedarLoom/cedarloom/commit/9592c9da40ba5a4272f1c66c7873fa08503d6718))
* **workflow:** decide behavior-free changes by script and skip only their review ([#1836](https://github.com/CedarLoom/cedarloom/issues/1836)) ([69563af](https://github.com/CedarLoom/cedarloom/commit/69563af82e1cddc5ed151fab837a2a576d97fd1b))
* **workflow:** parallel steps, multi-agent fan-out and merge steps in flow templates ([#1822](https://github.com/CedarLoom/cedarloom/issues/1822)) ([7ee8bb1](https://github.com/CedarLoom/cedarloom/commit/7ee8bb1028549a1031fb665826c4cba40e181169))
* **workflow:** ship today's flow as builtin/default and compile it with the flow config ([#1820](https://github.com/CedarLoom/cedarloom/issues/1820)) ([0cc08ac](https://github.com/CedarLoom/cedarloom/commit/0cc08acba1c9f30f6994b3556f9a5aa095079edd))


### Bug fixes

* **accounts:** skip cswap accounts at or past their 5-hour line ([#1797](https://github.com/CedarLoom/cedarloom/issues/1797)) ([08ae509](https://github.com/CedarLoom/cedarloom/commit/08ae509b425a4d83f0908d6a481e21f63a5b946a))
* **ci:** remove Docker Hub pulls from workflows, devcontainer, and engine tests ([#1804](https://github.com/CedarLoom/cedarloom/issues/1804)) ([aef7eff](https://github.com/CedarLoom/cedarloom/commit/aef7efff8d6ed5e8a4bbd625edf0771771cdf7ae))
* **cli:** clean up doctor cache temp files, drop unused exports and update ADR 0012 ([#1807](https://github.com/CedarLoom/cedarloom/issues/1807)) ([12ae9c3](https://github.com/CedarLoom/cedarloom/commit/12ae9c382c8f54eebd8820d012c3845c25ce529f))
* **cli:** ext add and update follow a git insteadOf rewrite between https and ssh ([#1786](https://github.com/CedarLoom/cedarloom/issues/1786)) ([c9c3153](https://github.com/CedarLoom/cedarloom/commit/c9c3153302435bb8fc4621a908e90cdfa67ea2f9))
* **cli:** ext add and update refuse a pinned commit no branch or tag of the source holds ([#1787](https://github.com/CedarLoom/cedarloom/issues/1787)) ([18d3713](https://github.com/CedarLoom/cedarloom/commit/18d371362a0a251ffc62cdf1fc392c0e64b11f28))
* **cli:** refresh Claude marketplaces via marketplace update when in extraKnownMarketplaces ([#1803](https://github.com/CedarLoom/cedarloom/issues/1803)) ([e555389](https://github.com/CedarLoom/cedarloom/commit/e555389d12b187476e65f564d5f6d48251c65a56))
* **core:** a flow run ends escalated once its fix rounds are spent, and no cycle hides behind recheck to fix ([#1841](https://github.com/CedarLoom/cedarloom/issues/1841)) ([ba9268f](https://github.com/CedarLoom/cedarloom/commit/ba9268f497fcee9bc994530caab8e27f55218a16))
* **core:** a flow template's findings reach the gate only through a fix step ([#1843](https://github.com/CedarLoom/cedarloom/issues/1843)) ([007d728](https://github.com/CedarLoom/cedarloom/commit/007d7281dbc695fc55be3c085a0d42506a08a653))
* **core:** a flow template's parallel step has at most one writing branch ([#1846](https://github.com/CedarLoom/cedarloom/issues/1846)) ([3915332](https://github.com/CedarLoom/cedarloom/commit/3915332bf28ee5afc87ac27bba832996969cc4ae))
* **core:** a flow template's writes ship only through a passing checks gate ([#1839](https://github.com/CedarLoom/cedarloom/issues/1839)) ([082d9ab](https://github.com/CedarLoom/cedarloom/commit/082d9abae1c36660adfcdd2aaf41e841f48ee87b))
* **core:** a project flow template's step models never rank below the owner's ([#1849](https://github.com/CedarLoom/cedarloom/issues/1849)) ([a0dc006](https://github.com/CedarLoom/cedarloom/commit/a0dc00628bd2e03c5092bdfffb76b97f6ebaee70))
* **core:** hold every flow template to the config's gates ([#1826](https://github.com/CedarLoom/cedarloom/issues/1826)) ([16d989a](https://github.com/CedarLoom/cedarloom/commit/16d989af6dac447508081519abdffb69629ea7ff))
* **review:** the Gemini reviewer reads its brief when it runs headless ([#1853](https://github.com/CedarLoom/cedarloom/issues/1853)) ([6034f25](https://github.com/CedarLoom/cedarloom/commit/6034f25426b831ab60c10b336a4d95210d924cbc))
* **session:** rewrite verified GitHub SSH alias origins to https in job clones ([#1835](https://github.com/CedarLoom/cedarloom/issues/1835)) ([fd9e3f4](https://github.com/CedarLoom/cedarloom/commit/fd9e3f4a3b4eb8b91190fa106b506c6a4e2e5e91))
* **watcher:** Dependabot settings are not owner-only ([#1816](https://github.com/CedarLoom/cedarloom/issues/1816)) ([b7bad23](https://github.com/CedarLoom/cedarloom/commit/b7bad23f420fbedd508730ff9c7492a1746abfaf))
* **watcher:** keep a lost restart record's count and lock restarts.json ([#1825](https://github.com/CedarLoom/cedarloom/issues/1825)) ([8ea6d2f](https://github.com/CedarLoom/cedarloom/commit/8ea6d2ffb4ee1212826f931bc02456efa7279261))
* **watcher:** keep no restart records waiting in memory; a lost record loosens no count ([#1834](https://github.com/CedarLoom/cedarloom/issues/1834)) ([8ca6fc7](https://github.com/CedarLoom/cedarloom/commit/8ca6fc7876bab67bebf1c40972c248e8a234bc4a))
* **watcher:** keep restart heads in the watcher's own state, not in comments ([#1821](https://github.com/CedarLoom/cedarloom/issues/1821)) ([0a33e35](https://github.com/CedarLoom/cedarloom/commit/0a33e353315f38d58b2a088b0a4fea2cc8bb3822))
* **watcher:** only the watcher's own record of a conflict follow-up clears the same-checks stop ([#1833](https://github.com/CedarLoom/cedarloom/issues/1833)) ([662dbc6](https://github.com/CedarLoom/cedarloom/commit/662dbc6bf9958c1316bae658d6482413a3ce4eb1))
* **watcher:** trust the watcher's own records, not comments, for the bypass extra conflict worker and no-tries ([#1848](https://github.com/CedarLoom/cedarloom/issues/1848)) ([86c23a1](https://github.com/CedarLoom/cedarloom/commit/86c23a115279be8c87fb6a3289f0be430dfc98a8))


### Performance

* **ci:** run guard and ask hook test suites in-process and cache V8 bytecode ([#1788](https://github.com/CedarLoom/cedarloom/issues/1788)) ([fe78494](https://github.com/CedarLoom/cedarloom/commit/fe7849437973cd9ca00a6ebd8fa77f0e47675466))

## [0.43.0](https://github.com/CedarLoom/cedarloom/compare/v0.42.0...v0.43.0) (2026-12-16)


### ⚠ BREAKING CHANGES

* **models:** list the open-weight models at every grade, each on its model providers ([#1763](https://github.com/CedarLoom/cedarloom/issues/1763))
* **config:** labels by role in the user config, with common default names ([#1775](https://github.com/CedarLoom/cedarloom/issues/1775))
* **session:** extension session providers replace the absolute-path session value ([#1766](https://github.com/CedarLoom/cedarloom/issues/1766))
* **plugin:** depend on @cedarloom/skills and remove moved skills ([#1765](https://github.com/CedarLoom/cedarloom/issues/1765))
* **workers:** load agent plugins from approved extensions and remove workers.plugins ([#1753](https://github.com/CedarLoom/cedarloom/issues/1753))
* **cli:** make the command's host calls through the plugin's providers ([#1733](https://github.com/CedarLoom/cedarloom/issues/1733))
* **watcher:** one cswap account per Claude Code worker ([#1739](https://github.com/CedarLoom/cedarloom/issues/1739))

### Features

* **cli:** make the command's host calls through the plugin's providers ([#1733](https://github.com/CedarLoom/cedarloom/issues/1733)) ([7804d4d](https://github.com/CedarLoom/cedarloom/commit/7804d4d9647c4a501b0e8149577b84361d3f338d))
* **config:** labels by role in the user config, with common default names ([#1775](https://github.com/CedarLoom/cedarloom/issues/1775)) ([938faaf](https://github.com/CedarLoom/cedarloom/commit/938faaf58e4c3fff902c9ae7dc30e7a570333207))
* **models:** list the open-weight models at every grade, each on its model providers ([#1763](https://github.com/CedarLoom/cedarloom/issues/1763)) ([c35c243](https://github.com/CedarLoom/cedarloom/commit/c35c243244f230d0bb3747ef96bd913958aa5464))
* **plugin:** depend on @cedarloom/skills and remove moved skills ([#1765](https://github.com/CedarLoom/cedarloom/issues/1765)) ([2ef7e78](https://github.com/CedarLoom/cedarloom/commit/2ef7e788047649e07f5c8ed0848f5ea07c2667e9))
* **providers:** an experimental Colab batch provider runs the rubric judge's prompts as one vLLM batch ([#1767](https://github.com/CedarLoom/cedarloom/issues/1767)) ([966f55c](https://github.com/CedarLoom/cedarloom/commit/966f55c37914bb5d7db5d19acf74a3f4b2e438d7))
* **session:** extension session providers replace the absolute-path session value ([#1766](https://github.com/CedarLoom/cedarloom/issues/1766)) ([ef554a1](https://github.com/CedarLoom/cedarloom/commit/ef554a1512d79b1ae5d5619e7fdd25c9ca385108))
* **watcher:** one cswap account per Claude Code worker ([#1739](https://github.com/CedarLoom/cedarloom/issues/1739)) ([4fb4a95](https://github.com/CedarLoom/cedarloom/commit/4fb4a953e179fabf7a6f331a2015840f74fa8962))
* **watcher:** record planned vs unplanned run end reasons ([#1758](https://github.com/CedarLoom/cedarloom/issues/1758)) ([7cc7007](https://github.com/CedarLoom/cedarloom/commit/7cc70077448fd6187f4e2f68932879ee526da782))
* **workers:** load agent plugins from approved extensions and remove workers.plugins ([#1753](https://github.com/CedarLoom/cedarloom/issues/1753)) ([11d7922](https://github.com/CedarLoom/cedarloom/commit/11d7922d44b9680da146f36989fa5b3e4cf76b83))


### Bug fixes

* **review:** a vendor at its usage limit never blocks the review ([#1771](https://github.com/CedarLoom/cedarloom/issues/1771)) ([a57ec93](https://github.com/CedarLoom/cedarloom/commit/a57ec9390ded4b6b7bb619c0690a9822b310dc8b))

## [0.42.0](https://github.com/CedarLoom/cedarloom/compare/v0.41.0...v0.42.0) (2026-12-16)


### Features

* **cli:** add cedarloom capabilities --json and SessionStart active line ([#1713](https://github.com/CedarLoom/cedarloom/issues/1713)) ([c5db568](https://github.com/CedarLoom/cedarloom/commit/c5db5681656ff284d8750fd0bc347023fd85f5a1))
* **cli:** cedarloom answer posts the owner's choice after reading the question again ([#1715](https://github.com/CedarLoom/cedarloom/issues/1715)) ([0a07591](https://github.com/CedarLoom/cedarloom/commit/0a07591c1d89ee2cfafed5b2b054be6ded4586fc))
* **cli:** cedarloom ext add, list and remove with manifest validation and pinned user-scope store ([#1695](https://github.com/CedarLoom/cedarloom/issues/1695)) ([deba922](https://github.com/CedarLoom/cedarloom/commit/deba922861581aa857397fb8ce4f8ba802bc2fc2))
* **cli:** cedarloom ext approve, update and approved catalog ([#1734](https://github.com/CedarLoom/cedarloom/issues/1734)) ([6f4fc80](https://github.com/CedarLoom/cedarloom/commit/6f4fc80dbbf6388e4cd83182f8feb0e399e63ee8))
* **cli:** cedarloom ext run with scrubbed env, timeout, output cap and schema check ([#1740](https://github.com/CedarLoom/cedarloom/issues/1740)) ([f9be101](https://github.com/CedarLoom/cedarloom/commit/f9be101ca201bbfd9743fcbb1ba2265e64b04bb7))
* **cli:** expose cedarloom backlog fetch, apply and propose bridge ([#1732](https://github.com/CedarLoom/cedarloom/issues/1732)) ([3aec58e](https://github.com/CedarLoom/cedarloom/commit/3aec58e438090aab14af4c355ab86f9aaeb03469))
* **cli:** expose cedarloom kaizen, issue and ready-check bridges ([#1731](https://github.com/CedarLoom/cedarloom/issues/1731)) ([5e299b5](https://github.com/CedarLoom/cedarloom/commit/5e299b55174e7b55219d4f356ede4981298546d6))
* **monitor:** report tokens, sessions and last use per tool, skill and subagent ([#1707](https://github.com/CedarLoom/cedarloom/issues/1707)) ([9163366](https://github.com/CedarLoom/cedarloom/commit/91633664e16d6c37921ac0e6c36fdeb05b192c74))
* npm-pinned updates, score parts, agent models and non-numeric blockers ([#1711](https://github.com/CedarLoom/cedarloom/issues/1711)) ([c8c5ec1](https://github.com/CedarLoom/cedarloom/commit/c8c5ec101a7c591d9b3ff7805700066ec5547db7))
* **providers:** add experimental Azure DevOps repository provider ([#1735](https://github.com/CedarLoom/cedarloom/issues/1735)) ([5bee0cd](https://github.com/CedarLoom/cedarloom/commit/5bee0cd98c53f1a214df8dbd7d9996cb31ed1954))
* **providers:** add experimental Gitea and Forgejo repository provider ([#1718](https://github.com/CedarLoom/cedarloom/issues/1718)) ([9090062](https://github.com/CedarLoom/cedarloom/commit/9090062ec361f432d3dcfb7b2ddb28beaff432b4))
* **providers:** add experimental GitLab repository provider ([#1698](https://github.com/CedarLoom/cedarloom/issues/1698)) ([bbca946](https://github.com/CedarLoom/cedarloom/commit/bbca9466c9644e7422785755ba2ab5293f604b6c))
* **providers:** an accounts capability with cswap and signed-in providers ([#1726](https://github.com/CedarLoom/cedarloom/issues/1726)) ([318d4e3](https://github.com/CedarLoom/cedarloom/commit/318d4e3851f420cf0da10d7fec0dfaa4d5f3f907))


### Bug fixes

* **adapter:** run Compose devcontainers on Docker with Bake checks on ([#1714](https://github.com/CedarLoom/cedarloom/issues/1714)) ([3046b71](https://github.com/CedarLoom/cedarloom/commit/3046b71ef13d702f54fedbf371375533295b749a))
* **lint:** define scorer and bench suite file formats and refuse unreadable scorer values ([#1730](https://github.com/CedarLoom/cedarloom/issues/1730)) ([b284770](https://github.com/CedarLoom/cedarloom/commit/b2847708041555defc70d0aef6a53a7ac0937f3c))
* **monitor:** tighten subagent matching, Codex turns and attribution tests ([#1727](https://github.com/CedarLoom/cedarloom/issues/1727)) ([6e2c709](https://github.com/CedarLoom/cedarloom/commit/6e2c709db798b45987036768acd68b47b9075a10))
* **sandbox:** forward JIRA_EMAIL into srt sandboxed workers ([#1716](https://github.com/CedarLoom/cedarloom/issues/1716)) ([db570ab](https://github.com/CedarLoom/cedarloom/commit/db570ab52bd5c848e8b68f9f1bff6686c5809f42))
* **watcher:** accept email-shaped and dotted logins in precheck writers ([#1712](https://github.com/CedarLoom/cedarloom/issues/1712)) ([ef1d59c](https://github.com/CedarLoom/cedarloom/commit/ef1d59c3f2bbac479e6d786a9d455d112f78400a))


### Documentation

* **changelog:** reword v0.41.0 sandbox entry ([#1709](https://github.com/CedarLoom/cedarloom/issues/1709)) ([9e9c7ad](https://github.com/CedarLoom/cedarloom/commit/9e9c7ad272c9a4efff3e70f650977e0b20fdd975))
* **decisions:** add ADR 0013 flow templates and the run journal ([#1717](https://github.com/CedarLoom/cedarloom/issues/1717)) ([29805ef](https://github.com/CedarLoom/cedarloom/commit/29805eff2df4c5c01b563912ab94c356e1a36fc7))
* **readme:** add Acknowledgements section ([#1708](https://github.com/CedarLoom/cedarloom/issues/1708)) ([07d15a4](https://github.com/CedarLoom/cedarloom/commit/07d15a49384052fbdead6150dd02115cbb31942a))
* **readme:** add four more Acknowledgements entries ([#1710](https://github.com/CedarLoom/cedarloom/issues/1710)) ([b225c44](https://github.com/CedarLoom/cedarloom/commit/b225c4439a62218ee0597eaa279664c322a6568d))

## [0.41.0](https://github.com/CedarLoom/cedarloom/compare/v0.40.0...v0.41.0) (2026-12-16)


### ⚠ BREAKING CHANGES

* **config:** a flow key in cedarloom.json sets the review gates and follow-up cap, which a project may only tighten ([#1688](https://github.com/CedarLoom/cedarloom/issues/1688))
* **watcher:** a merge grade from the worker's merge risk lines, the issue's Risk class and the agent's revert rate holds or times each merge ([#1682](https://github.com/CedarLoom/cedarloom/issues/1682))
* **watcher:** review-bot findings get follow-up fixes at each risk class, from a reviewBots list ([#1671](https://github.com/CedarLoom/cedarloom/issues/1671))
* **sandbox:** a sandboxed job clone is a full clone that borrows no objects ([#1683](https://github.com/CedarLoom/cedarloom/issues/1683))
* **sandbox:** a pinned srt replaces the earlier Seatbelt profile ([#1649](https://github.com/CedarLoom/cedarloom/issues/1649))
* **providers:** contracts return neutral typed results, no jq or gh fields ([#1669](https://github.com/CedarLoom/cedarloom/issues/1669))
* **session:** provider capabilities, worker session links, per-repo sessions, and resource hold thresholds ([#1673](https://github.com/CedarLoom/cedarloom/issues/1673))
* **session:** worker credentials and environment by provider ([#1655](https://github.com/CedarLoom/cedarloom/issues/1655))
* **session:** worker worktrees reuse a fixed slot path per clone, so path-keyed compile caches hit ([#1663](https://github.com/CedarLoom/cedarloom/issues/1663))
* **guard:** one guard with a judge per host CLI and one for HTTP clients ([#1659](https://github.com/CedarLoom/cedarloom/issues/1659))

### Features

* **cli:** cedarloom take and release hand a worker's task to a person, whom the watcher leaves the job to until the release ([#1685](https://github.com/CedarLoom/cedarloom/issues/1685)) ([f7530b1](https://github.com/CedarLoom/cedarloom/commit/f7530b1f329f9fa65d24bc69a71825a65e92935e))
* **config:** a flow key in cedarloom.json sets the review gates and follow-up cap, which a project may only tighten ([#1688](https://github.com/CedarLoom/cedarloom/issues/1688)) ([e50c9c0](https://github.com/CedarLoom/cedarloom/commit/e50c9c09450cbd947c082016b2cd1f16710c504a))
* **guard:** judges for GitLab, Gitea and Forgejo, Azure DevOps, Linear and Jira ([#1687](https://github.com/CedarLoom/cedarloom/issues/1687)) ([90fdcde](https://github.com/CedarLoom/cedarloom/commit/90fdcde932a0a08b1d2a48843706ec84c8efc7d8))
* **guard:** one guard with a judge per host CLI and one for HTTP clients ([#1659](https://github.com/CedarLoom/cedarloom/issues/1659)) ([004a1d2](https://github.com/CedarLoom/cedarloom/commit/004a1d27df9e6189b87e624b3779695cb498935f))
* **providers:** an experimental marker per provider ([#1652](https://github.com/CedarLoom/cedarloom/issues/1652)) ([9465bcc](https://github.com/CedarLoom/cedarloom/commit/9465bcc1056be6630f1e4af54c4f84f33de82572))
* **providers:** contracts return neutral typed results, no jq or gh fields ([#1669](https://github.com/CedarLoom/cedarloom/issues/1669)) ([a2df5b0](https://github.com/CedarLoom/cedarloom/commit/a2df5b0c275f793e5fda61710b58a39df4aa27c9))
* **providers:** experimental issue providers for GitLab, Gitea and Forgejo, Azure DevOps, Linear and Jira ([#1692](https://github.com/CedarLoom/cedarloom/issues/1692)) ([82b0291](https://github.com/CedarLoom/cedarloom/commit/82b02917294be3b23ae4bf424b1abbacd3dddfd4))
* **providers:** repository and issues providers join the registry, picked per repository ([#1648](https://github.com/CedarLoom/cedarloom/issues/1648)) ([256019c](https://github.com/CedarLoom/cedarloom/commit/256019c7920d2718a89c605a570066f6c082e1ff))
* **sandbox:** a pinned srt replaces the earlier Seatbelt profile ([#1649](https://github.com/CedarLoom/cedarloom/issues/1649)) ([beb4472](https://github.com/CedarLoom/cedarloom/commit/beb44721220582009302239d6a487b311c15b194))
* **sandbox:** srt runs sandboxed workers on Linux through bubblewrap ([#1684](https://github.com/CedarLoom/cedarloom/issues/1684)) ([6598a44](https://github.com/CedarLoom/cedarloom/commit/6598a44fa7b57d701b21e18364761eb664bfa4f8))
* **session:** provider capabilities, worker session links, per-repo sessions, and resource hold thresholds ([#1673](https://github.com/CedarLoom/cedarloom/issues/1673)) ([9f36c6b](https://github.com/CedarLoom/cedarloom/commit/9f36c6b0ae2f0ba8cf4866865f0d8038dd4af693))
* **session:** worker credentials and environment by provider ([#1655](https://github.com/CedarLoom/cedarloom/issues/1655)) ([8b2bf91](https://github.com/CedarLoom/cedarloom/commit/8b2bf915025d5fef49f00f9c8fb972d80a4b41e9))
* **session:** worker worktrees reuse a fixed slot path per clone, so path-keyed compile caches hit ([#1663](https://github.com/CedarLoom/cedarloom/issues/1663)) ([dd7ea37](https://github.com/CedarLoom/cedarloom/commit/dd7ea371b1617486919162f6aba4cb9f73dd7cc7))
* **setup:** recommend the host with the srt sandbox where a repository has no dev container ([#1681](https://github.com/CedarLoom/cedarloom/issues/1681)) ([8e00581](https://github.com/CedarLoom/cedarloom/commit/8e0058111d0b5b98cac3a031ccda740a1a970dc7))
* **skills:** each skill description carries its own "Use when" trigger ([#1597](https://github.com/CedarLoom/cedarloom/issues/1597)) ([e6d2b3a](https://github.com/CedarLoom/cedarloom/commit/e6d2b3a181362840d370f8e657b99af642137c00))
* **watcher:** 24 hours of resource readings, and a trigger-eval baseline ([#1660](https://github.com/CedarLoom/cedarloom/issues/1660)) ([8fb9449](https://github.com/CedarLoom/cedarloom/commit/8fb94496ff5484b86390445977b16eca420e4f72))
* **watcher:** a base that requires a merge queue gets the pull request enqueued at the judged head ([#1676](https://github.com/CedarLoom/cedarloom/issues/1676)) ([5e678d8](https://github.com/CedarLoom/cedarloom/commit/5e678d8f0dab623ab8f7b761e1de7841a2e57f7c))
* **watcher:** a merge grade from the worker's merge risk lines, the issue's Risk class and the agent's revert rate holds or times each merge ([#1682](https://github.com/CedarLoom/cedarloom/issues/1682)) ([77c0d88](https://github.com/CedarLoom/cedarloom/commit/77c0d884eede49321b1e5f0af1de22f78ca66f04))
* **watcher:** a reply that starts with an option letter answers the worker's question ([#1686](https://github.com/CedarLoom/cedarloom/issues/1686)) ([2466da3](https://github.com/CedarLoom/cedarloom/commit/2466da3b3c99ecf726748cd44462d5877c52f61d))
* **watcher:** queue and cap edits under one lock, and a maxNeedsOwner hold on ready builds ([#1670](https://github.com/CedarLoom/cedarloom/issues/1670)) ([a949b21](https://github.com/CedarLoom/cedarloom/commit/a949b21fcedc73d4ca822a3fc166b6c12b648830))
* **watcher:** review-bot findings get follow-up fixes at each risk class, from a reviewBots list ([#1671](https://github.com/CedarLoom/cedarloom/issues/1671)) ([0cbc998](https://github.com/CedarLoom/cedarloom/commit/0cbc99865253a541db2fcfca5ba0cc71c2a90f2c))


### Bug fixes

* **ci:** pnpm and the dev container CLI install by hash from a lockfile ([#1661](https://github.com/CedarLoom/cedarloom/issues/1661)) ([f27f988](https://github.com/CedarLoom/cedarloom/commit/f27f988850f5149fd4bf0f7ede11b0d5879e4469))
* **sandbox:** a sandboxed job clone is a full clone that borrows no objects ([#1683](https://github.com/CedarLoom/cedarloom/issues/1683)) ([604fef8](https://github.com/CedarLoom/cedarloom/commit/604fef84b94fd5b670687b2747e8aa157cc9a631))
* **session:** cleanup reads a job's worktree through its own git folder ([#1658](https://github.com/CedarLoom/cedarloom/issues/1658)) ([dec2801](https://github.com/CedarLoom/cedarloom/commit/dec280143703257ea0d17fee797b7d909f8d9fb7))
* **session:** end a plain worker whose process group lingers after its result ([#1647](https://github.com/CedarLoom/cedarloom/issues/1647)) ([0e419d3](https://github.com/CedarLoom/cedarloom/commit/0e419d35682d6cb3bae312cb32f0211400040130))
* **watcher:** text.mts joins the owner-only paths ([#1650](https://github.com/CedarLoom/cedarloom/issues/1650)) ([6056862](https://github.com/CedarLoom/cedarloom/commit/60568620a5725e792af488914edad556c45f48d2))
* **workflow:** handle undecided red-tests, --skip fallback and leftover bench room ([#1654](https://github.com/CedarLoom/cedarloom/issues/1654)) ([3e7afb9](https://github.com/CedarLoom/cedarloom/commit/3e7afb977d424878f68eb68e92f683de625dcc43))


### Documentation

* say what isolates a worker today, and define providers and their capabilities ([#1672](https://github.com/CedarLoom/cedarloom/issues/1672)) ([1e309c9](https://github.com/CedarLoom/cedarloom/commit/1e309c981a3eaf5899081d7099a57f4b06e05774))

## [0.40.0](https://github.com/CedarLoom/cedarloom/compare/v0.39.0...v0.40.0) (2026-12-15)


### ⚠ BREAKING CHANGES

* **watcher:** a worker's question carries lettered options and a recommendation ([#1615](https://github.com/CedarLoom/cedarloom/issues/1615))
* **skills:** skills take the Agent Skills layout, with scripts/, references/ and assets/ ([#1595](https://github.com/CedarLoom/cedarloom/issues/1595))
* **release:** tags are v<version>, and each release is named cedarloom v<version> with one flat list of notes ([#1527](https://github.com/CedarLoom/cedarloom/issues/1527))
* **maintain:** a scheduled maintain run files one plan issue for the owner to accept ([#1506](https://github.com/CedarLoom/cedarloom/issues/1506))
* monitor and bench folders ([#1494](https://github.com/CedarLoom/cedarloom/issues/1494))
* core folder for config, state, git and the provider registry ([#1491](https://github.com/CedarLoom/cedarloom/issues/1491))

### Features

* batch 2 of 2026-12-15 (notify command, failure reason classes, fast lane docs, four hosts) ([#1614](https://github.com/CedarLoom/cedarloom/issues/1614)) ([d753dd9](https://github.com/CedarLoom/cedarloom/commit/d753dd95d5f91b9cc63e17baeb43bcec8b915e95))
* batch 2026-12-15: follow-up caps, owner notices, review depth per risk, red tests, stale work and bench findings ([#1610](https://github.com/CedarLoom/cedarloom/issues/1610)) ([c43ec5e](https://github.com/CedarLoom/cedarloom/commit/c43ec5ee78b82c407cde43034caaee8ea09b948b))
* **bench:** the bench runs Codex and Antigravity configurations ([#1508](https://github.com/CedarLoom/cedarloom/issues/1508)) ([1762854](https://github.com/CedarLoom/cedarloom/commit/1762854760c29f5ee27451642bd07b1fa86a116f))
* **cli:** cedarloom merge merges the merge steps you confirm in a terminal, the watcher's own code last ([#1481](https://github.com/CedarLoom/cedarloom/issues/1481)) ([d7c7775](https://github.com/CedarLoom/cedarloom/commit/d7c777593944b8bc796fa52e60297c107a1f82a5))
* **cli:** doctor notes a signed-in agent missing from the user config's agents ([#1490](https://github.com/CedarLoom/cedarloom/issues/1490)) ([342665d](https://github.com/CedarLoom/cedarloom/commit/342665d98cd6bebdffc8671b870c41b7fe37ead3))
* **cli:** status and resources show what CedarLoom uses, in total and by component ([#1594](https://github.com/CedarLoom/cedarloom/issues/1594)) ([d1ce1f9](https://github.com/CedarLoom/cedarloom/commit/d1ce1f99fe7f47389b2c8785cc71cd459723ed99))
* **maintain:** a scheduled maintain run files one plan issue for the owner to accept ([#1506](https://github.com/CedarLoom/cedarloom/issues/1506)) ([6ca7436](https://github.com/CedarLoom/cedarloom/commit/6ca7436c90b1b4331cc8370f69f076b6718efa19))
* **monitor:** kaizen groups causes in a child run on the improve role, recording its tokens ([#1586](https://github.com/CedarLoom/cedarloom/issues/1586)) ([0b46d13](https://github.com/CedarLoom/cedarloom/commit/0b46d13c9cb483aa5c119c2efcdd820667c4625b))
* **sandbox:** a SandboxProvider contract with none and seatbelt, refusing instead of running unsandboxed ([#1529](https://github.com/CedarLoom/cedarloom/issues/1529)) ([c087394](https://github.com/CedarLoom/cedarloom/commit/c0873943b0e22b1ac4ba6a8643634e73d9682c4b))
* **sandbox:** sandboxed workers push with a repository-scoped token and sign with a dedicated bot key ([#1592](https://github.com/CedarLoom/cedarloom/issues/1592)) ([45908a2](https://github.com/CedarLoom/cedarloom/commit/45908a290e5379094b57640c238fc05f9c4e3a41))
* **scan:** count sandboxed job sessions, and document the sandbox and its limits ([#1612](https://github.com/CedarLoom/cedarloom/issues/1612)) ([705d457](https://github.com/CedarLoom/cedarloom/commit/705d457a314b1d0fd02b2956f6085ebaa6a43824))
* **skills:** skills take the Agent Skills layout, with scripts/, references/ and assets/ ([#1595](https://github.com/CedarLoom/cedarloom/issues/1595)) ([ca8df57](https://github.com/CedarLoom/cedarloom/commit/ca8df578a62dcdf6913b9a3f35bb4f5dccc64e27))
* strict tsconfigs, scores by scope with judge tokens, cedarloom score for one task, owner issues in todo ([#1492](https://github.com/CedarLoom/cedarloom/issues/1492)) ([81b8016](https://github.com/CedarLoom/cedarloom/commit/81b8016c611b79600157b076f2d167260ed440d7))
* **watcher:** a conflict in generated files alone is regenerated in the dev container, no worker ([#1516](https://github.com/CedarLoom/cedarloom/issues/1516)) ([c04b9f0](https://github.com/CedarLoom/cedarloom/commit/c04b9f0d6af11f435bc1399a8b0b6b23aa604639))
* **watcher:** a failed build worker's retry starts on the first build candidate ([#1512](https://github.com/CedarLoom/cedarloom/issues/1512)) ([6f0e332](https://github.com/CedarLoom/cedarloom/commit/6f0e332cf206ac0db569a7626333deeca09da717))
* **watcher:** a ready issue of Risk: critical starts on the first build candidate alone ([#1488](https://github.com/CedarLoom/cedarloom/issues/1488)) ([0e9cc39](https://github.com/CedarLoom/cedarloom/commit/0e9cc39ffc511f5396ff2cf5a09d1b46963bc6b3))
* **watcher:** a worker's question carries lettered options and a recommendation ([#1615](https://github.com/CedarLoom/cedarloom/issues/1615)) ([3453ece](https://github.com/CedarLoom/cedarloom/commit/3453ece3ee4e3c687ae982d5646543a3212ae4d6))
* **watcher:** an ended job frees its disk, a closed pull request's worker goes salvaged, and cedarloom clean --dry-run lists the plan ([#1504](https://github.com/CedarLoom/cedarloom/issues/1504)) ([066c355](https://github.com/CedarLoom/cedarloom/commit/066c355a6309bb6835f43db9b8781f601d710821))
* **watcher:** capacity gate counts machine-wide memory and load and pauses follow-ups past hard thresholds ([#1596](https://github.com/CedarLoom/cedarloom/issues/1596)) ([b8c628e](https://github.com/CedarLoom/cedarloom/commit/b8c628e35a1127b425b63ba5629978ad6c44b724))
* **watcher:** critical work opens to a build candidate the bench shows within a fixed margin of the first ([#1522](https://github.com/CedarLoom/cedarloom/issues/1522)) ([552fa97](https://github.com/CedarLoom/cedarloom/commit/552fa9764ffe7936cec8801395c153eaaf6af8ae))
* **watcher:** graded candidates go by weekly room per hour to reset ([#1525](https://github.com/CedarLoom/cedarloom/issues/1525)) ([f5dc68e](https://github.com/CedarLoom/cedarloom/commit/f5dc68e2e19e1bcafabec3c6357407d66598ec2e))
* **watcher:** graded roles start on the agent with the most usage room ([#1482](https://github.com/CedarLoom/cedarloom/issues/1482)) ([ce89111](https://github.com/CedarLoom/cedarloom/commit/ce8911117a68d428882e2e960eae76c8dfc03a12))


### Bug fixes

* **monitor:** serialize scoring across processes ([#1587](https://github.com/CedarLoom/cedarloom/issues/1587)) ([fe6715a](https://github.com/CedarLoom/cedarloom/commit/fe6715a51d7bfd8e4ae13f163e4d75c4f67355f6))
* **providers:** plain and terminal refuse a Codex worker whose CedarLoom hooks are off ([#1486](https://github.com/CedarLoom/cedarloom/issues/1486)) ([6b1f69e](https://github.com/CedarLoom/cedarloom/commit/6b1f69e2a0fd7533f18783d8d4263a3087613109))
* **text:** read Size and Starts after from a GitHub issue form ([#1605](https://github.com/CedarLoom/cedarloom/issues/1605)) ([ea3490e](https://github.com/CedarLoom/cedarloom/commit/ea3490e220c74533ec7ecf6d282370535ae4c014))
* **watcher:** waiting critical and retried issues in one area take no slot ([#1591](https://github.com/CedarLoom/cedarloom/issues/1591)) ([ecf1676](https://github.com/CedarLoom/cedarloom/commit/ecf16763fb2c3df5cb0298151b413feb9f9ccfc4))


### Documentation

* **instructions:** the always-loaded working rules shed their reasons and repeated labels ([#1585](https://github.com/CedarLoom/cedarloom/issues/1585)) ([84484ae](https://github.com/CedarLoom/cedarloom/commit/84484aea077a90d15c337ca528c68c50e0f44c59))
* pages in folders by topic, one section per command and topic ([#1505](https://github.com/CedarLoom/cedarloom/issues/1505)) ([0b6085c](https://github.com/CedarLoom/cedarloom/commit/0b6085c2f646ec9d90c7dc91d280381ea641738d))


### Refactoring

* core folder for config, state, git and the provider registry ([#1491](https://github.com/CedarLoom/cedarloom/issues/1491)) ([00b4860](https://github.com/CedarLoom/cedarloom/commit/00b48602cd27ca70d528483a32f94238cb83cc16))
* monitor and bench folders ([#1494](https://github.com/CedarLoom/cedarloom/issues/1494)) ([f798e8f](https://github.com/CedarLoom/cedarloom/commit/f798e8f6740e83704b7490bc2a8b896674558248))


### CI

* **release:** tags are v&lt;version&gt;, and each release is named cedarloom v&lt;version&gt; with one flat list of notes ([#1527](https://github.com/CedarLoom/cedarloom/issues/1527)) ([ef7be31](https://github.com/CedarLoom/cedarloom/commit/ef7be31f1b20941ff8c5471a0cce74faea93ea24))

## [0.39.0](https://github.com/CedarLoom/cedarloom/compare/cedarloom-v0.38.0...cedarloom-v0.39.0) (2026-12-14)


### ⚠ BREAKING CHANGES

* --agent and the agent field replace --host and host ([#1483](https://github.com/CedarLoom/cedarloom/issues/1483))
* **watcher:** a conflict worker starts mid-merge, with the conflicted files and hunks in its brief ([#1471](https://github.com/CedarLoom/cedarloom/issues/1471))
* agent config keys replace host keys ([#1476](https://github.com/CedarLoom/cedarloom/issues/1476))
* **watcher:** cedarloom start runs the supervisor under launchd or a systemd user unit, so a kill or reboot restarts it ([#1460](https://github.com/CedarLoom/cedarloom/issues/1460))
* batch 6 of 2026-12-14 (bench replay suite, bench key and splits, nudge, todo holds, OpenCode install, leftover reset stop) ([#1433](https://github.com/CedarLoom/cedarloom/issues/1433))
* session providers replace runtime adapters ([#1458](https://github.com/CedarLoom/cedarloom/issues/1458))
* **plugin:** retire report.html and Chart.js, delete dead pipeline modules and trim unused adapters ([#1431](https://github.com/CedarLoom/cedarloom/issues/1431))
* **backlog,kaizen:** one plan issue per automated run, the owner accepts items before any work ([#1429](https://github.com/CedarLoom/cedarloom/issues/1429))
* batch 4 of 2026-12-14 (CI waits, bench suggest and init, ready and issue new, schedule spacing, devcontainer cache) ([#1423](https://github.com/CedarLoom/cedarloom/issues/1423))

### Features

* --agent and the agent field replace --host and host ([#1483](https://github.com/CedarLoom/cedarloom/issues/1483)) ([48cad5f](https://github.com/CedarLoom/cedarloom/commit/48cad5f5b40c34f0838499cb66f0b8100f38b084))
* agent config keys replace host keys ([#1476](https://github.com/CedarLoom/cedarloom/issues/1476)) ([3ca5bd7](https://github.com/CedarLoom/cedarloom/commit/3ca5bd7e960d355201d153b4c3def5a60a5ffcfc))
* **backlog,kaizen:** one plan issue per automated run, the owner accepts items before any work ([#1429](https://github.com/CedarLoom/cedarloom/issues/1429)) ([202195a](https://github.com/CedarLoom/cedarloom/commit/202195a10b990eaba65e58522fcd5c4074af3d70))
* batch 4 of 2026-12-14 (CI waits, bench suggest and init, ready and issue new, schedule spacing, devcontainer cache) ([#1423](https://github.com/CedarLoom/cedarloom/issues/1423)) ([b9f97e9](https://github.com/CedarLoom/cedarloom/commit/b9f97e946f9231207cac8ef2e32111091154e073))
* batch 6 of 2026-12-14 (bench replay suite, bench key and splits, nudge, todo holds, OpenCode install, leftover reset stop) ([#1433](https://github.com/CedarLoom/cedarloom/issues/1433)) ([5e8b6d1](https://github.com/CedarLoom/cedarloom/commit/5e8b6d158795101a6524afac09647b4a0ee6157c))
* **cli:** cedarloom config schema --json prints every config key with its scopes and security or merging effect ([#1484](https://github.com/CedarLoom/cedarloom/issues/1484)) ([957ef9e](https://github.com/CedarLoom/cedarloom/commit/957ef9ea94b54ec70e2b7f8eb436d860e97b6302))
* **cli:** watch list --json names each watched repository's clone and whether the watcher would work there ([#1487](https://github.com/CedarLoom/cedarloom/issues/1487)) ([c6281b2](https://github.com/CedarLoom/cedarloom/commit/c6281b208b2a8008d689dc22e6a30050ec7d0c4d))
* **plugin:** retire report.html and Chart.js, delete dead pipeline modules and trim unused adapters ([#1431](https://github.com/CedarLoom/cedarloom/issues/1431)) ([fce0034](https://github.com/CedarLoom/cedarloom/commit/fce00343e53e5ca557d5d4a6a26671ab7b043f10))
* **rules:** section 9 is the CedarLoom output style the user settings select, and a rule on Antigravity ([#1389](https://github.com/CedarLoom/cedarloom/issues/1389)) ([3af3966](https://github.com/CedarLoom/cedarloom/commit/3af396678aed487e684acdb46010726e3df3a571))
* session providers replace runtime adapters ([#1458](https://github.com/CedarLoom/cedarloom/issues/1458)) ([c7fff38](https://github.com/CedarLoom/cedarloom/commit/c7fff385113a96aa85598fbffcb9804d7a57b757))
* **site:** Pagefind search, the CLI and app docs in the sidebar, underlined prose links ([#1426](https://github.com/CedarLoom/cedarloom/issues/1426)) ([b7280b7](https://github.com/CedarLoom/cedarloom/commit/b7280b78363ffe337267c68cce42ab548e00dcae))
* **watcher:** a clean pull request with no checks merges by the usual rules ([#1456](https://github.com/CedarLoom/cedarloom/issues/1456)) ([87ae8c5](https://github.com/CedarLoom/cedarloom/commit/87ae8c51d123dd6efd059448c1b72b261eea8a09))
* **watcher:** a conflict worker starts mid-merge, with the conflicted files and hunks in its brief ([#1471](https://github.com/CedarLoom/cedarloom/issues/1471)) ([d45872d](https://github.com/CedarLoom/cedarloom/commit/d45872dacf38e04cfc07e1441d038299fa7511e6))
* **watcher:** a red fix worker that finds no code cause asks for one rerun, and the watcher runs it ([#1457](https://github.com/CedarLoom/cedarloom/issues/1457)) ([8e66b7e](https://github.com/CedarLoom/cedarloom/commit/8e66b7ebf0c83475c7083a5323f73fc45f71d163))
* **watcher:** batch 7 of 2026-12-14: stall by progress, log rotation, pull request lists in the count query, update config check ([#1472](https://github.com/CedarLoom/cedarloom/issues/1472)) ([5aa1750](https://github.com/CedarLoom/cedarloom/commit/5aa1750d8306876d32f4ed8fa9a34dcac31e4682))
* **watcher:** cedarloom start runs the supervisor under launchd or a systemd user unit, so a kill or reboot restarts it ([#1460](https://github.com/CedarLoom/cedarloom/issues/1460)) ([df8a31d](https://github.com/CedarLoom/cedarloom/commit/df8a31da197b7844915f572b228ef490411fbd94))
* **watcher:** ownerAsk bypass, set once in the user config, takes a default for every stop of the watcher ([#1425](https://github.com/CedarLoom/cedarloom/issues/1425)) ([bf86009](https://github.com/CedarLoom/cedarloom/commit/bf8600950b20ca30170210676cbdd4e53ef57dc5))
* **watcher:** the label cl:uncapped from a writer lifts a task's usage caps ([#1474](https://github.com/CedarLoom/cedarloom/issues/1474)) ([c565b3c](https://github.com/CedarLoom/cedarloom/commit/c565b3cb1f1236736fcee46c737287e1d7898862))
* **watcher:** workers take a default in place of a question as ownerAsk allows ([#1430](https://github.com/CedarLoom/cedarloom/issues/1430)) ([5df9558](https://github.com/CedarLoom/cedarloom/commit/5df9558e60e7ddae0b8d8386ddb184bad9c59ac7))


### Bug Fixes

* **adapter:** Orca workers get the worker settings, continue and readable worktree names ([#1432](https://github.com/CedarLoom/cedarloom/issues/1432)) ([bdfeebb](https://github.com/CedarLoom/cedarloom/commit/bdfeebbea43dd06e94b9679e3de4a1481777e0cb))
* batch 5 of 2026-12-14, review fixes for setup, choices and shared devcontainer images ([#1428](https://github.com/CedarLoom/cedarloom/issues/1428)) ([507aca9](https://github.com/CedarLoom/cedarloom/commit/507aca9864043409897b13dca67e17cac245b842))
* **cli:** read structured watcher state instead of watcher.log, and lint cli and .github/scripts with Oxlint ([#1434](https://github.com/CedarLoom/cedarloom/issues/1434)) ([0c5af6e](https://github.com/CedarLoom/cedarloom/commit/0c5af6eabbeb79f8bfae11588ac1b51ba1c62fa6))
* **watcher:** a failed push-only run on the default branch no longer holds merges ([#1462](https://github.com/CedarLoom/cedarloom/issues/1462)) ([bf6751e](https://github.com/CedarLoom/cedarloom/commit/bf6751e98e554dd056f2ebd96cb8d1bbd06f0632))


### Performance Improvements

* **watcher:** write polled pull requests to pulls.json and read them in todo ([#1466](https://github.com/CedarLoom/cedarloom/issues/1466)) ([0121fa2](https://github.com/CedarLoom/cedarloom/commit/0121fa2523d069eaeabd83597801b938a7e46e60))

## [0.38.0](https://github.com/CedarLoom/cedarloom/compare/cedarloom-v0.37.0...cedarloom-v0.38.0) (2026-12-14)


### ⚠ BREAKING CHANGES

* batch 3 of 2026-12-14 (tune becomes kaizen, mishaps merges into it) ([#1421](https://github.com/CedarLoom/cedarloom/issues/1421))
* **backlog:** automated backlog runs file proposals for the owner and apply nothing ([#1419](https://github.com/CedarLoom/cedarloom/issues/1419))
* **guard:** removing an issue or its Done when items needs the owner's consent ([#1413](https://github.com/CedarLoom/cedarloom/issues/1413))
* **tune:** the improve step files issues for the owner and opens no pull request ([#1414](https://github.com/CedarLoom/cedarloom/issues/1414))
* **watcher:** the overlap wait goes, so overlapping work starts in parallel and conflict follow-ups resolve it ([#1407](https://github.com/CedarLoom/cedarloom/issues/1407))
* **watcher:** hot-file parking goes, and the overlap wait is the one rule for overlapping work ([#1357](https://github.com/CedarLoom/cedarloom/issues/1357))

### Features

* **backlog:** automated backlog runs file proposals for the owner and apply nothing ([#1419](https://github.com/CedarLoom/cedarloom/issues/1419)) ([fb3e897](https://github.com/CedarLoom/cedarloom/commit/fb3e8973f049b10a28468493394423937a20760c))
* batch 2 of 2026-12-14 (ended-job reasons, config facts, logs and status JSON, CLI reads, bench checks and report) ([#1408](https://github.com/CedarLoom/cedarloom/issues/1408)) ([0376c6c](https://github.com/CedarLoom/cedarloom/commit/0376c6c81aa1f81854aa12773e5a2781e3174a65))
* batch 3 of 2026-12-14 (tune becomes kaizen, mishaps merges into it) ([#1421](https://github.com/CedarLoom/cedarloom/issues/1421)) ([a6268c5](https://github.com/CedarLoom/cedarloom/commit/a6268c511815aca6a424586ecc41ce02a01a1af4))
* batch of 2026-12-14 (job outcomes, gate.mts, CLI reads, mishaps, scores, bench fields) ([#1392](https://github.com/CedarLoom/cedarloom/issues/1392)) ([cf507ef](https://github.com/CedarLoom/cedarloom/commit/cf507ef9587caa3027dd6cad76da6e6246cc2206))
* **brand:** package @cedarloom/design-tokens with Mantine dark-mode selectors ([#1420](https://github.com/CedarLoom/cedarloom/issues/1420)) ([ed8edd5](https://github.com/CedarLoom/cedarloom/commit/ed8edd5f69d13f4f8958451db0d304a8e02f6189))
* **cli:** cedarloom usage --json prints each account's usage against its lines ([#1388](https://github.com/CedarLoom/cedarloom/issues/1388)) ([a882a3a](https://github.com/CedarLoom/cedarloom/commit/a882a3a64e0e8ad50ddbbcc90cf52b0d882503a4))
* **guard:** removing an issue or its Done when items needs the owner's consent ([#1413](https://github.com/CedarLoom/cedarloom/issues/1413)) ([4c9c9b1](https://github.com/CedarLoom/cedarloom/commit/4c9c9b17db2dd4be4810537023c8aca644932fb1))
* **tune:** the improve step files issues for the owner and opens no pull request ([#1414](https://github.com/CedarLoom/cedarloom/issues/1414)) ([0059562](https://github.com/CedarLoom/cedarloom/commit/0059562aace0dc0f46e8c707ebbbe4e41701eccc))
* **watcher:** a green pull request whose base moved gets the base merged in, and merges once that head is green ([#1398](https://github.com/CedarLoom/cedarloom/issues/1398)) ([1623230](https://github.com/CedarLoom/cedarloom/commit/162323047b44ad962ac6301ff32aa9754b9303e3))
* **watcher:** hot-file parking goes, and the overlap wait is the one rule for overlapping work ([#1357](https://github.com/CedarLoom/cedarloom/issues/1357)) ([b81a830](https://github.com/CedarLoom/cedarloom/commit/b81a8305e0fb655488b0316fa555a759da45ba3e))
* **watcher:** one change probe, shared dev container images and full suites in CI only ([#1402](https://github.com/CedarLoom/cedarloom/issues/1402)) ([9486fb8](https://github.com/CedarLoom/cedarloom/commit/9486fb8de1c5f90fd25133b228dede193bbd05ac))
* **watcher:** record each job's active time and its waits by cause, apart from worker metrics ([#1340](https://github.com/CedarLoom/cedarloom/issues/1340)) ([1c9add4](https://github.com/CedarLoom/cedarloom/commit/1c9add4284282e331d111cc1984e4ece6d3a1b3a))
* **watcher:** review-bot text tagged only Minor or Nitpick starts no follow-up and waits for the next one or the merge ([#1341](https://github.com/CedarLoom/cedarloom/issues/1341)) ([c5a81cf](https://github.com/CedarLoom/cedarloom/commit/c5a81cfe4446e5cc066eab19db0d3791f4742943))
* **watcher:** the overlap wait goes, so overlapping work starts in parallel and conflict follow-ups resolve it ([#1407](https://github.com/CedarLoom/cedarloom/issues/1407)) ([1b6b64b](https://github.com/CedarLoom/cedarloom/commit/1b6b64b62ec654f53191915498eef0caf901b3a2))
* **workflow:** builders split a big change instead of shipping a stopgap, and reviewers block one without the owner's yes ([#1384](https://github.com/CedarLoom/cedarloom/issues/1384)) ([ef3accd](https://github.com/CedarLoom/cedarloom/commit/ef3accde512d2730a15cfc8c32368fabd77f0312))
* **workflow:** wait-checks.mts blocks until a pull request's checks end and prints only the failed ones ([#1339](https://github.com/CedarLoom/cedarloom/issues/1339)) ([5c3dcb8](https://github.com/CedarLoom/cedarloom/commit/5c3dcb8330d5c4187411559c239fefe4c8d348c5))


### Bug Fixes

* **monitor:** cedarloom report streams its output and reads each ready label once ([#1386](https://github.com/CedarLoom/cedarloom/issues/1386)) ([4881d41](https://github.com/CedarLoom/cedarloom/commit/4881d41fc372932a183275c58ddc70620c791c9b))
* **watcher:** the GitHub budget wait paces the watcher's own calls, not the whole account's spend ([#1397](https://github.com/CedarLoom/cedarloom/issues/1397)) ([184cc17](https://github.com/CedarLoom/cedarloom/commit/184cc174905acf7364d046abb497a26c725270db))


### Performance Improvements

* **watcher:** a green head merges 3 minutes after the watcher first saw it, not 3 minutes after it first saw it green ([#1399](https://github.com/CedarLoom/cedarloom/issues/1399)) ([e970291](https://github.com/CedarLoom/cedarloom/commit/e970291877e1db96b09ad6fe6370158111ce9a32))
* **watcher:** blocked-by, alert, branch-run and workflow reads are conditional, so an unchanged answer costs no budget ([#1400](https://github.com/CedarLoom/cedarloom/issues/1400)) ([81d24ed](https://github.com/CedarLoom/cedarloom/commit/81d24ed4455fcaba5d2798b6e376ebfbcbb7efd0))

## [0.37.0](https://github.com/CedarLoom/cedarloom/compare/cedarloom-v0.36.0...cedarloom-v0.37.0) (2026-12-14)


### ⚠ BREAKING CHANGES

* **watcher:** the ownerAsk level autonomous is named auto ([#1354](https://github.com/CedarLoom/cedarloom/issues/1354))
* **workflow:** text.mts pr finds the template, fills and checks a pull request body in one call ([#1318](https://github.com/CedarLoom/cedarloom/issues/1318))

### Features

* **monitor:** cedarloom report --json prints the usage report's data ([#1373](https://github.com/CedarLoom/cedarloom/issues/1373)) ([3a94c5c](https://github.com/CedarLoom/cedarloom/commit/3a94c5c0d6ea4d5d27765d18562f8e5d64672932))
* **watcher:** the ownerAsk level autonomous is named auto ([#1354](https://github.com/CedarLoom/cedarloom/issues/1354)) ([724da00](https://github.com/CedarLoom/cedarloom/commit/724da00131f813c010e24c83cc7d70847c246e68))
* **workflow:** text.mts pr finds the template, fills and checks a pull request body in one call ([#1318](https://github.com/CedarLoom/cedarloom/issues/1318)) ([4eb4e2d](https://github.com/CedarLoom/cedarloom/commit/4eb4e2d5b7d5578b7a22832b8c969daf1e81277e))

## [0.36.0](https://github.com/CedarLoom/cedarloom/compare/cedarloom-v0.35.0...cedarloom-v0.36.0) (2026-12-14)


### ⚠ BREAKING CHANGES

* **watcher:** the owner-only paths hold only what runs code in CI or on the host or controls merges ([#1348](https://github.com/CedarLoom/cedarloom/issues/1348))

### Features

* **watcher:** an ownerAsk level per user and repository, and balanced takes a recorded default for capped, failed and answered-thread work ([#1316](https://github.com/CedarLoom/cedarloom/issues/1316)) ([8f1852a](https://github.com/CedarLoom/cedarloom/commit/8f1852ab6cdf2a33fdc89ef16f15e6a565072739))
* **watcher:** the owner-only paths hold only what runs code in CI or on the host or controls merges ([#1348](https://github.com/CedarLoom/cedarloom/issues/1348)) ([b3b3e55](https://github.com/CedarLoom/cedarloom/commit/b3b3e5519d53008eec2dbcf7f701b9bf16659661))

## [0.35.0](https://github.com/CedarLoom/cedarloom/compare/cedarloom-v0.34.0...cedarloom-v0.35.0) (2026-12-14)


### ⚠ BREAKING CHANGES

* security hardening ([#1330](https://github.com/CedarLoom/cedarloom/issues/1330))
* **watcher:** usage caps as switchable metrics, price-weighted tokens and output tokens, rounded to smooth numbers ([#1288](https://github.com/CedarLoom/cedarloom/issues/1288))

### Features

* **watcher:** a ready issue waits while an open pull request changes a file it names, in every repository ([#1315](https://github.com/CedarLoom/cedarloom/issues/1315)) ([983bdf8](https://github.com/CedarLoom/cedarloom/commit/983bdf8448fb5bca7e009cfb614bba9231315733))
* **watcher:** idle repositories list no pull requests, REST reads are conditional, and polls pace by the GitHub budget left ([#1331](https://github.com/CedarLoom/cedarloom/issues/1331)) ([f43ab22](https://github.com/CedarLoom/cedarloom/commit/f43ab222d6ed87474d46a0475ac3b1569f8bbde5))
* **watcher:** usage caps as switchable metrics, price-weighted tokens and output tokens, rounded to smooth numbers ([#1288](https://github.com/CedarLoom/cedarloom/issues/1288)) ([a10c214](https://github.com/CedarLoom/cedarloom/commit/a10c21421a9465505aafb62b6c520adc5324f632))
* **workflow:** review.mts run runs every command and candidate reviewer in one call ([#1313](https://github.com/CedarLoom/cedarloom/issues/1313)) ([8736ff6](https://github.com/CedarLoom/cedarloom/commit/8736ff681a060837bf273b4cbb05d341bef7531b))


### Bug Fixes

* **audit:** the token budget report names the text agents load in short lines and warns on no per-repository path ([#1334](https://github.com/CedarLoom/cedarloom/issues/1334)) ([7fe9e93](https://github.com/CedarLoom/cedarloom/commit/7fe9e939d74d214ba768e53e87b531dd1aa2bec8))
* security hardening ([#1330](https://github.com/CedarLoom/cedarloom/issues/1330)) ([c21f8fa](https://github.com/CedarLoom/cedarloom/commit/c21f8fabe31699cd14f1971456ef928f479e6bf5))

## [0.34.0](https://github.com/CedarLoom/cedarloom/compare/cedarloom-v0.33.0...cedarloom-v0.34.0) (2026-12-13)


### ⚠ BREAKING CHANGES

* **watcher:** log levels, and every watcher, supervisor and worker end in the log ([#1274](https://github.com/CedarLoom/cedarloom/issues/1274))

### Features

* **cli:** approve more or unlimited usage for one task, and show each running job's cap ([#1280](https://github.com/CedarLoom/cedarloom/issues/1280)) ([4d9646a](https://github.com/CedarLoom/cedarloom/commit/4d9646a6f0e42dbc636c7cb654baf92c20adae76))
* **monitor:** opt-in weekly model analysis files improvement issues ([#1287](https://github.com/CedarLoom/cedarloom/issues/1287)) ([4cc7318](https://github.com/CedarLoom/cedarloom/commit/4cc7318f616815068c065a50d3484237303d921f))
* **site:** the shared top bar lists Home, App, Workflow, CLI, Directory and Plugins ([#1312](https://github.com/CedarLoom/cedarloom/issues/1312)) ([32c50de](https://github.com/CedarLoom/cedarloom/commit/32c50de38421206d72f9f798cb9cc40e553f8bd9))
* **site:** the shared top bar lists Home, Workflow, CLI, App, Directory and Plugins ([#1314](https://github.com/CedarLoom/cedarloom/issues/1314)) ([5e2d9fb](https://github.com/CedarLoom/cedarloom/commit/5e2d9fb545e80182ed92d5f4860badf96e1fb11b))
* **site:** the shared top bar names CedarLoom's plugins for other programs Integrations, at /integrations/ ([#1317](https://github.com/CedarLoom/cedarloom/issues/1317)) ([28809c1](https://github.com/CedarLoom/cedarloom/commit/28809c1acf88f57d3412acff97584afb1d00fcbc))
* **watcher:** a ready issue waits for the time or pull request its Starts after line names ([#1286](https://github.com/CedarLoom/cedarloom/issues/1286)) ([f161c87](https://github.com/CedarLoom/cedarloom/commit/f161c876b73f53bb6d859dfd5d5fb33a1e66a1c0))
* **watcher:** adopt a green fix pull request on a red default branch ([#1281](https://github.com/CedarLoom/cedarloom/issues/1281)) ([c5b3869](https://github.com/CedarLoom/cedarloom/commit/c5b386999ba5af1d161616835785cca1f22b81ec))
* **watcher:** log levels, and every watcher, supervisor and worker end in the log ([#1274](https://github.com/CedarLoom/cedarloom/issues/1274)) ([9a7bdea](https://github.com/CedarLoom/cedarloom/commit/9a7bdea193b5f938fa66273ce52e68aaab3f31fe))

## [0.33.0](https://github.com/CedarLoom/cedarloom/compare/cedarloom-v0.32.0...cedarloom-v0.33.0) (2026-12-13)


### Features

* **watcher:** areas plan a monorepo's projects apart, with limits per area ([#1263](https://github.com/CedarLoom/cedarloom/issues/1263)) ([7badc76](https://github.com/CedarLoom/cedarloom/commit/7badc764c7a7a373c127036b1ceea8f32175668c))


### Bug Fixes

* **watcher:** a run stopped at its usage cap loses no finished work ([#1265](https://github.com/CedarLoom/cedarloom/issues/1265)) ([d4a11e5](https://github.com/CedarLoom/cedarloom/commit/d4a11e5d6a7ad41ff7cf4828abc121b6e992bdb2))

## [0.32.0](https://github.com/CedarLoom/cedarloom/compare/cedarloom-v0.31.0...cedarloom-v0.32.0) (2026-12-13)


### Features

* **bench:** a configuration pins the CedarLoom version, and --compare runs two versions ([#1235](https://github.com/CedarLoom/cedarloom/issues/1235)) ([dd169f0](https://github.com/CedarLoom/cedarloom/commit/dd169f015214a12a2dea3b6aacec10089b63aba3))
* **cli:** bench add, remove, list and suggest build suites from finished tasks ([#1230](https://github.com/CedarLoom/cedarloom/issues/1230)) ([a0cc574](https://github.com/CedarLoom/cedarloom/commit/a0cc57496d632f7bbba53312b069b7735edbb7fd))
* **config:** judge, improve and analyze take their own model role, a grade or a candidate list ([#1238](https://github.com/CedarLoom/cedarloom/issues/1238)) ([69a33f3](https://github.com/CedarLoom/cedarloom/commit/69a33f3a5ad69e788b6f46702a7d32e534ce9158))
* **config:** models.build names a model per issue size from bench results ([#1246](https://github.com/CedarLoom/cedarloom/issues/1246)) ([0887301](https://github.com/CedarLoom/cedarloom/commit/088730118066466a6d3170621ec918640db52118))
* **score:** scorers and bench suites load from user and project folders ([#1241](https://github.com/CedarLoom/cedarloom/issues/1241)) ([461b14d](https://github.com/CedarLoom/cedarloom/commit/461b14d7e3eb2c92bb520d45114775e8d31907ce))
* **tune:** a weekly run turns repeated failures into at most three instruction pull requests ([#1229](https://github.com/CedarLoom/cedarloom/issues/1229)) ([986e9f7](https://github.com/CedarLoom/cedarloom/commit/986e9f7b08600b4753a2a9702e72d60572cffd92))
* **watcher:** follow-up and conflict runs recheck only their own commits ([#1262](https://github.com/CedarLoom/cedarloom/issues/1262)) ([3013010](https://github.com/CedarLoom/cedarloom/commit/301301037128a8929a8b659301666f1432e052dc))
* **watcher:** queue a bench run or a scoring batch on usage room a reset would discard, and a bench run for a new model ([#1245](https://github.com/CedarLoom/cedarloom/issues/1245)) ([85c2489](https://github.com/CedarLoom/cedarloom/commit/85c2489617b1a956052a53cfc91d15fa7836cec9))
* **watcher:** the host worker cap stops losing memory to leftover containers and stale start reserves ([#1237](https://github.com/CedarLoom/cedarloom/issues/1237)) ([9c69624](https://github.com/CedarLoom/cedarloom/commit/9c696245ead508bddde7fb973e22eb6e928a8dbc))


### Bug Fixes

* **cli:** bench writes no suite file through a link at its temporary name ([#1244](https://github.com/CedarLoom/cedarloom/issues/1244)) ([19bb687](https://github.com/CedarLoom/cedarloom/commit/19bb68753b50328a72da8411a3b897e5fd6d97ff))

## [0.31.0](https://github.com/CedarLoom/cedarloom/compare/cedarloom-v0.30.0...cedarloom-v0.31.0) (2026-12-12)


### ⚠ BREAKING CHANGES

* **monitor:** three script detectors record mishaps, and the summary and baseline scripts go ([#1224](https://github.com/CedarLoom/cedarloom/issues/1224))

### Features

* **bench:** run a suite as a matrix of configurations, k runs per cell, graded by checks ([#1227](https://github.com/CedarLoom/cedarloom/issues/1227)) ([1ddb74b](https://github.com/CedarLoom/cedarloom/commit/1ddb74bd446cbd636e95e0123e4a76ca5239d9b0))
* **cli:** cedarloom measures prints the tune script's measures ([#1228](https://github.com/CedarLoom/cedarloom/issues/1228)) ([a032294](https://github.com/CedarLoom/cedarloom/commit/a032294cc9dc7ec8bc3bb45ca97f30215e50579e))
* **monitor:** three script detectors record mishaps, and the summary and baseline scripts go ([#1224](https://github.com/CedarLoom/cedarloom/issues/1224)) ([8692ad3](https://github.com/CedarLoom/cedarloom/commit/8692ad36372a1631e9b56d40bfdf7fb832e75641))
* **tune:** a tune skill prints the plan's measures and proposes three changes at most ([#1226](https://github.com/CedarLoom/cedarloom/issues/1226)) ([40a2215](https://github.com/CedarLoom/cedarloom/commit/40a221547f89b85d5e5842ae009b62185a9a8c8c))
* **watcher:** a security alert fix skips the open pull request limit ([#1225](https://github.com/CedarLoom/cedarloom/issues/1225)) ([6fd4ee9](https://github.com/CedarLoom/cedarloom/commit/6fd4ee99ec9c882581cb934577560d164193c821))
* **watcher:** a task over four times the median usage stops as capped ([#1215](https://github.com/CedarLoom/cedarloom/issues/1215)) ([ec00785](https://github.com/CedarLoom/cedarloom/commit/ec00785c0544bd38bd6a0ec9ea75108c57e86da4))
* **watcher:** high security alerts are raised again after 7 days, and secret scanning alerts reach the owner ([#1222](https://github.com/CedarLoom/cedarloom/issues/1222)) ([5060c89](https://github.com/CedarLoom/cedarloom/commit/5060c894afe14a45825abf35df40c498edcd5ef0))
* **watcher:** the worker brief names its time limit and where to report a problem ([#1216](https://github.com/CedarLoom/cedarloom/issues/1216)) ([47966aa](https://github.com/CedarLoom/cedarloom/commit/47966aab9d94efcf58f9dae8358a1a02f99c6618))
* **workflow:** the ready check refuses a done item whose check already passes on the default branch ([#1219](https://github.com/CedarLoom/cedarloom/issues/1219)) ([189f262](https://github.com/CedarLoom/cedarloom/commit/189f26205b3726e624f113731d8176a7e580ca07))


### Bug Fixes

* **tasks:** an external reviewer's tokens count in its worker's task ([#1223](https://github.com/CedarLoom/cedarloom/issues/1223)) ([19b60c1](https://github.com/CedarLoom/cedarloom/commit/19b60c1e5917c3133bfdf8041acae3cf73ad9ac2))
* **watcher:** no review-request comment when only the author could review ([#1220](https://github.com/CedarLoom/cedarloom/issues/1220)) ([98c8c8b](https://github.com/CedarLoom/cedarloom/commit/98c8c8b4c177424311cebcdb12164193a3093a89))
* **watcher:** open the pull request of a pushed branch after a GitHub 5xx ([#1221](https://github.com/CedarLoom/cedarloom/issues/1221)) ([91719a3](https://github.com/CedarLoom/cedarloom/commit/91719a315d3e91f4ce71200d09de79f71b328f76))

## [0.30.0](https://github.com/CedarLoom/cedarloom/compare/cedarloom-v0.29.0...cedarloom-v0.30.0) (2026-12-12)


### ⚠ BREAKING CHANGES

* **watcher:** coordinatorHours becomes scheduleHours, and no text names a coordinator ([#1207](https://github.com/CedarLoom/cedarloom/issues/1207))
* **workflow:** a worker ends at pull request open, and the watcher's follow-ups own CI ([#1206](https://github.com/CedarLoom/cedarloom/issues/1206))
* **rules:** the working rules stay under 700 words, each with its reason ([#1203](https://github.com/CedarLoom/cedarloom/issues/1203))
* **watcher:** the watcher starts one build worker per ready issue ([#1198](https://github.com/CedarLoom/cedarloom/issues/1198))
* **config:** separate switches for the monitor scripts and the mishap line ([#1197](https://github.com/CedarLoom/cedarloom/issues/1197))
* **workflow:** the default flow mandates no gather and no recheck ([#1191](https://github.com/CedarLoom/cedarloom/issues/1191))
* **watcher:** follow a worker's pull request until it merges, and count only workers' pull requests ([#1188](https://github.com/CedarLoom/cedarloom/issues/1188))
* **adapter:** Claude workers start with fixed settings, a plugin allowlist, deny rules and a non-empty brief ([#1175](https://github.com/CedarLoom/cedarloom/issues/1175))
* **review:** a Claude reviewer runs /code-review once instead of a second pass ([#1185](https://github.com/CedarLoom/cedarloom/issues/1185))
* **watcher:** lower the open pull request defaults to 4, 2 and 1 ([#1183](https://github.com/CedarLoom/cedarloom/issues/1183))

### Features

* **adapter:** Claude workers start with fixed settings, a plugin allowlist, deny rules and a non-empty brief ([#1175](https://github.com/CedarLoom/cedarloom/issues/1175)) ([8f9ca71](https://github.com/CedarLoom/cedarloom/commit/8f9ca71c6858372e0bfbd7fc56e69003fba8ffd8))
* **backlog:** a verdict panel, a defer action and a spec check before the ready label ([#1200](https://github.com/CedarLoom/cedarloom/issues/1200)) ([3d6b97b](https://github.com/CedarLoom/cedarloom/commit/3d6b97b388c0c8cfa1bd0acaff1be8658d12ca33))
* **ci:** a docs check fails on paths, commands and pages the docs name but the repository lacks ([#1212](https://github.com/CedarLoom/cedarloom/issues/1212)) ([45d89db](https://github.com/CedarLoom/cedarloom/commit/45d89db05a99b3a25cae891d43e0593a79ca0374))
* **cli:** overview lists ready issues with their blockers ([#1186](https://github.com/CedarLoom/cedarloom/issues/1186)) ([5038410](https://github.com/CedarLoom/cedarloom/commit/50384103cdaa3cb010c700eaeaf38356f7a82c57))
* **config:** config set writes a chosen scope, and config show names the scope of every value ([#1168](https://github.com/CedarLoom/cedarloom/issues/1168)) ([700b208](https://github.com/CedarLoom/cedarloom/commit/700b20837bb45686677289a938cfb2a9f32dfaf2))
* **config:** separate switches for the monitor scripts and the mishap line ([#1197](https://github.com/CedarLoom/cedarloom/issues/1197)) ([2e257af](https://github.com/CedarLoom/cedarloom/commit/2e257afaa50c628b9141e3cf13ecc3fea2116771))
* **review:** a Claude reviewer runs /code-review once instead of a second pass ([#1185](https://github.com/CedarLoom/cedarloom/issues/1185)) ([dc0e3b2](https://github.com/CedarLoom/cedarloom/commit/dc0e3b238ce7efbe140e5be2ad4de025ba7d4873))
* **rules:** the working rules stay under 700 words, each with its reason ([#1203](https://github.com/CedarLoom/cedarloom/issues/1203)) ([b954c6b](https://github.com/CedarLoom/cedarloom/commit/b954c6b8b32c92410925f7f40b7612f863838016))
* **score:** rubric scorers grade sampled runs and local sessions ([#1211](https://github.com/CedarLoom/cedarloom/issues/1211)) ([c44d2df](https://github.com/CedarLoom/cedarloom/commit/c44d2df50fae43efa8350fb5f4d31b13dcbd0001))
* **watcher:** a conflict follow-up tries a plain merge in code first ([#1196](https://github.com/CedarLoom/cedarloom/issues/1196)) ([624419d](https://github.com/CedarLoom/cedarloom/commit/624419d29e41ecbaf8e18b6f42421bfec1deb670))
* **watcher:** a failed scheduled or deploy run on a default branch opens one owner issue that quotes its failing step ([#1171](https://github.com/CedarLoom/cedarloom/issues/1171)) ([2e91c71](https://github.com/CedarLoom/cedarloom/commit/2e91c712cdc405f156ab6440a3d3328fa28a9dee))
* **watcher:** a ready issue whose body fails the ready check waits, with one comment ([#1214](https://github.com/CedarLoom/cedarloom/issues/1214)) ([fec66c9](https://github.com/CedarLoom/cedarloom/commit/fec66c9cc09b19d849fd8337a8a315b4ad9f7755))
* **watcher:** coordinatorHours becomes scheduleHours, and no text names a coordinator ([#1207](https://github.com/CedarLoom/cedarloom/issues/1207)) ([582c3b1](https://github.com/CedarLoom/cedarloom/commit/582c3b1114f1b00b2d47b5bb97c5c39372db04d2))
* **watcher:** follow a worker's pull request until it merges, and count only workers' pull requests ([#1188](https://github.com/CedarLoom/cedarloom/issues/1188)) ([63ce3cd](https://github.com/CedarLoom/cedarloom/commit/63ce3cd3cc9c84f7613c0e259161d17331d312c9))
* **watcher:** lift its own needs-owner once the review threads are resolved ([#1170](https://github.com/CedarLoom/cedarloom/issues/1170)) ([29b3003](https://github.com/CedarLoom/cedarloom/commit/29b300336c01e6c8f5f4941f7ec833b3d9184b26))
* **watcher:** lower the open pull request defaults to 4, 2 and 1 ([#1183](https://github.com/CedarLoom/cedarloom/issues/1183)) ([06c4128](https://github.com/CedarLoom/cedarloom/commit/06c41283553ceac808a1ffa36213943f1ffc49cf))
* **watcher:** the watcher closes its own Main red issues once the default branch is green ([#1192](https://github.com/CedarLoom/cedarloom/issues/1192)) ([ace4150](https://github.com/CedarLoom/cedarloom/commit/ace41501660318664bd88048153b0973d47e2eee))
* **watcher:** the watcher starts one build worker per ready issue ([#1198](https://github.com/CedarLoom/cedarloom/issues/1198)) ([8c14106](https://github.com/CedarLoom/cedarloom/commit/8c141067ec04c492db6a184a84868a9592e1d28a))
* **workflow:** a graded reviewer runs on the enabled host with the most usage room ([#1190](https://github.com/CedarLoom/cedarloom/issues/1190)) ([5a930ab](https://github.com/CedarLoom/cedarloom/commit/5a930ab643a596f3e28daea6de5f4cebbf8f8ced))
* **workflow:** a worker ends at pull request open, and the watcher's follow-ups own CI ([#1206](https://github.com/CedarLoom/cedarloom/issues/1206)) ([1c002af](https://github.com/CedarLoom/cedarloom/commit/1c002af6baac87b9066159319d4874404275582a))
* **workflow:** text.mts ready refuses issue bodies that break the goal rules ([#1193](https://github.com/CedarLoom/cedarloom/issues/1193)) ([ef82301](https://github.com/CedarLoom/cedarloom/commit/ef823016468a1a9b7cda3cf1a1be96a5480c7b91))
* **workflow:** the default flow mandates no gather and no recheck ([#1191](https://github.com/CedarLoom/cedarloom/issues/1191)) ([b5c1f66](https://github.com/CedarLoom/cedarloom/commit/b5c1f66cc569bf5caad177cda7f0221278e10722))
* **workflow:** the pull request marks each done item met or not met ([#1208](https://github.com/CedarLoom/cedarloom/issues/1208)) ([8eea559](https://github.com/CedarLoom/cedarloom/commit/8eea559df0161aa958045b461dec6daa00852992))


### Bug Fixes

* **cleanup:** merged agent worktrees that hold only dependency folders go ([#1199](https://github.com/CedarLoom/cedarloom/issues/1199)) ([666a67a](https://github.com/CedarLoom/cedarloom/commit/666a67aed01d91c48f8d507c842ccdfe9229285b))
* **cli:** doctor caps the size of a Directory download ([#1201](https://github.com/CedarLoom/cedarloom/issues/1201)) ([3d62d3d](https://github.com/CedarLoom/cedarloom/commit/3d62d3dae8e42b6a9def849d040e475c3279e7e9))
* **tasks:** task records count cache reads and subagent tokens apart ([#1195](https://github.com/CedarLoom/cedarloom/issues/1195)) ([e5aa111](https://github.com/CedarLoom/cedarloom/commit/e5aa11113f6db167590212980703cb2f60f3d363))
* **watcher:** a cl:session label with no live process goes after 30 minutes ([#1210](https://github.com/CedarLoom/cedarloom/issues/1210)) ([4b5b601](https://github.com/CedarLoom/cedarloom/commit/4b5b601e914cf4a3f37c971ca150b49d981d1967))
* **watcher:** a host whose last three workers ended without a result gets no starts for an hour ([#1209](https://github.com/CedarLoom/cedarloom/issues/1209)) ([8abc0e4](https://github.com/CedarLoom/cedarloom/commit/8abc0e43613fcafa7884dfffcdad3636c2a56f9f))
* **watcher:** a lost runner reruns once without a worker, and no worker reruns a failing test ([#1213](https://github.com/CedarLoom/cedarloom/issues/1213)) ([9917ba3](https://github.com/CedarLoom/cedarloom/commit/9917ba3272cb745da2927a773b38b7c5e7c1149a))
* **watcher:** a worker's ended event keeps its exit time ([#1194](https://github.com/CedarLoom/cedarloom/issues/1194)) ([6539602](https://github.com/CedarLoom/cedarloom/commit/6539602ff7f761aec7a7edf1c31de28b4a267b27))
* **watcher:** stop a worker with no transcript write for 15 minutes as stalled ([#1189](https://github.com/CedarLoom/cedarloom/issues/1189)) ([d5144ea](https://github.com/CedarLoom/cedarloom/commit/d5144ead763ee3bb906172fa2cce194382ccc228))

## [0.29.0](https://github.com/CedarLoom/cedarloom/compare/cedarloom-v0.28.0...cedarloom-v0.29.0) (2026-12-11)


### ⚠ BREAKING CHANGES

* **workflow:** the critical flow runs one completion check ([#1173](https://github.com/CedarLoom/cedarloom/issues/1173))
* **config:** the config scopes are named user, project and local ([#1166](https://github.com/CedarLoom/cedarloom/issues/1166))
* **adapter:** Claude workers need Claude Code 2.1.345 and resume across an account switch ([#1159](https://github.com/CedarLoom/cedarloom/issues/1159))
* **workflow:** the goal kind has six fields, at most 200 words and 1 to 4 checked done items ([#1157](https://github.com/CedarLoom/cedarloom/issues/1157))
* **ci:** remove the coverage floors ([#1156](https://github.com/CedarLoom/cedarloom/issues/1156))

### Features

* **cli:** cedarloom watch list prints the repositories the watcher polls ([#1169](https://github.com/CedarLoom/cedarloom/issues/1169)) ([f78b5a2](https://github.com/CedarLoom/cedarloom/commit/f78b5a2886594cf01c91b264d1a61bef240f1e33))
* **config:** the Codex and Gemini grade rows follow each vendor's tiers ([#1153](https://github.com/CedarLoom/cedarloom/issues/1153)) ([cc3ff9b](https://github.com/CedarLoom/cedarloom/commit/cc3ff9b9ccb76c1c221a0566e30eb76fe126a465))
* **config:** the config scopes are named user, project and local ([#1166](https://github.com/CedarLoom/cedarloom/issues/1166)) ([06ae9f5](https://github.com/CedarLoom/cedarloom/commit/06ae9f53eb67a011fcd5c2a7cfe4a8786f52989f))
* **tasks:** the task score counts failed tool calls and compares tokens with the kind median ([#1165](https://github.com/CedarLoom/cedarloom/issues/1165)) ([b9ca1d9](https://github.com/CedarLoom/cedarloom/commit/b9ca1d91f3f4544f486b0af631b55ec874d0665d))
* **workflow:** the critical flow runs one completion check ([#1173](https://github.com/CedarLoom/cedarloom/issues/1173)) ([7544436](https://github.com/CedarLoom/cedarloom/commit/7544436ded40a38002c80bc80c56a62954f73b37))
* **workflow:** the goal kind has six fields, at most 200 words and 1 to 4 checked done items ([#1157](https://github.com/CedarLoom/cedarloom/issues/1157)) ([9915be6](https://github.com/CedarLoom/cedarloom/commit/9915be61e7dd03438c894b96a581c53f10da4954))


### Bug Fixes

* **adapter:** Claude workers need Claude Code 2.1.345 and resume across an account switch ([#1159](https://github.com/CedarLoom/cedarloom/issues/1159)) ([9efd4bc](https://github.com/CedarLoom/cedarloom/commit/9efd4bc16d42080b1c617bcd364b0fb20cc6e52e))
* **adapter:** the cleanup stops and removes a finished worker's running dev container ([#1140](https://github.com/CedarLoom/cedarloom/issues/1140)) ([5f652dd](https://github.com/CedarLoom/cedarloom/commit/5f652dd59532decf873983ec884c22d9129d092a))
* **watcher:** every job the watcher starts records its host, model and tokens when it ends ([#1158](https://github.com/CedarLoom/cedarloom/issues/1158)) ([56f9a59](https://github.com/CedarLoom/cedarloom/commit/56f9a59c62328cf79d9b55e3b5a0448b38d257f3))
* **workflow:** text.mts checks no sentence length or sentence count ([#1155](https://github.com/CedarLoom/cedarloom/issues/1155)) ([b2b9c61](https://github.com/CedarLoom/cedarloom/commit/b2b9c61dce4153ca10903cd0d61d55508f2e382c))


### Miscellaneous Chores

* **ci:** remove the coverage floors ([#1156](https://github.com/CedarLoom/cedarloom/issues/1156)) ([aeb4586](https://github.com/CedarLoom/cedarloom/commit/aeb45866eee67e37565edce5125583a79bbadf83))

## [0.28.0](https://github.com/CedarLoom/cedarloom/compare/cedarloom-v0.27.0...cedarloom-v0.28.0) (2026-12-11)


### Features

* **cli:** doctor shows the Directory's safety flags for installed third-party skills ([#1077](https://github.com/CedarLoom/cedarloom/issues/1077)) ([7e4f733](https://github.com/CedarLoom/cedarloom/commit/7e4f733a6db9eef2d5da12065f40db9ef90c769f))
* **config:** ignore unknown nested keys in the committed cedarloom.json ([#1102](https://github.com/CedarLoom/cedarloom/issues/1102)) ([0faf261](https://github.com/CedarLoom/cedarloom/commit/0faf261be93393c0155b5f37538c6ef9a2005df9))
* **watcher:** a run stopped at its usage limit continues on the next candidate ([#1072](https://github.com/CedarLoom/cedarloom/issues/1072)) ([3de332b](https://github.com/CedarLoom/cedarloom/commit/3de332bb9555248bed14eda6bfe4a9d3f3431443))


### Bug Fixes

* **adapter:** an Antigravity worker starts only in a mode that can read files ([#1103](https://github.com/CedarLoom/cedarloom/issues/1103)) ([853aacf](https://github.com/CedarLoom/cedarloom/commit/853aacf41cfef860dc6f54c1768ceb4c9c367e12))
* **cedarloom:** critical work and the verify agent run at effort high, not xhigh ([#1097](https://github.com/CedarLoom/cedarloom/issues/1097)) ([05c0a49](https://github.com/CedarLoom/cedarloom/commit/05c0a490d8f2803da0faf4a976308fda1c428131))

## [0.27.0](https://github.com/CedarLoom/cedarloom/compare/cedarloom-v0.26.0...cedarloom-v0.27.0) (2026-12-11)


### Features

* **brand:** chart series and success color tokens ([#1090](https://github.com/CedarLoom/cedarloom/issues/1090)) ([aeaa02c](https://github.com/CedarLoom/cedarloom/commit/aeaa02c9822a699262ad4c3ac71064b961448ca6))
* **hooks:** subagents get the safety and evidence rules through SubagentStart ([#1091](https://github.com/CedarLoom/cedarloom/issues/1091)) ([2363638](https://github.com/CedarLoom/cedarloom/commit/2363638a1fc23aeeb1dab765ac52f74eb15940f3))
* **lint:** hooks, package scripts and managers, and dangerous commands ([#1087](https://github.com/CedarLoom/cedarloom/issues/1087)) ([240dadf](https://github.com/CedarLoom/cedarloom/commit/240dadfcb05b1d601c1c7feb5fd36de021d9ad66))
* **report:** a throughput view of merges, lead time and held starts ([#1095](https://github.com/CedarLoom/cedarloom/issues/1095)) ([f9f03a8](https://github.com/CedarLoom/cedarloom/commit/f9f03a838e1738c7d899612ec719c02c8f4ed65e))
* **rules:** a claim about current state comes from a read in this session ([#1089](https://github.com/CedarLoom/cedarloom/issues/1089)) ([cecf742](https://github.com/CedarLoom/cedarloom/commit/cecf7428962d6ba8c912cc0530806a13fdd29997))

## [0.26.0](https://github.com/CedarLoom/cedarloom/compare/cedarloom-v0.25.0...cedarloom-v0.26.0) (2026-12-10)


### ⚠ BREAKING CHANGES

* **watcher:** Orca, T3 Code and Paseo refuse a Codex worker while the hook trust is stale ([#1066](https://github.com/CedarLoom/cedarloom/issues/1066))
* **watcher:** scheduled runs start by time or merges, after ready work, one per repository at a time ([#1061](https://github.com/CedarLoom/cedarloom/issues/1061))
* **watcher:** parked work opens a draft pull request, and an issue whose worker still runs never goes to the owner ([#1054](https://github.com/CedarLoom/cedarloom/issues/1054))
* **watcher:** a durable task record from claim to merge, per phase ([#1045](https://github.com/CedarLoom/cedarloom/issues/1045))
* **watcher:** worker and open pull request limits per owner and repository, with defaults by priority ([#1044](https://github.com/CedarLoom/cedarloom/issues/1044))

### Features

* **cli:** doctor advises on a project auto memory that does not fully load ([#1046](https://github.com/CedarLoom/cedarloom/issues/1046)) ([ed5d076](https://github.com/CedarLoom/cedarloom/commit/ed5d076136abf0fefabb26e011bfe4c141ed0658))
* **cli:** doctor runs each CedarLoom hook with planted input ([#1060](https://github.com/CedarLoom/cedarloom/issues/1060)) ([70aeaf8](https://github.com/CedarLoom/cedarloom/commit/70aeaf87e86c873ce56207ca49ea292ae12b85ed))
* **cli:** status and an optional status line show what waits on the owner ([#1080](https://github.com/CedarLoom/cedarloom/issues/1080)) ([d214f9c](https://github.com/CedarLoom/cedarloom/commit/d214f9cb7c1b403ccc189a71543921d09358f3b3))
* **guard:** gh workflow run passes for a listed workflow on a non-default branch ([#1028](https://github.com/CedarLoom/cedarloom/issues/1028)) ([30cfba7](https://github.com/CedarLoom/cedarloom/commit/30cfba7a14e6d1f610ea19908563a3da176a2f4b))
* **lint:** cedarloom lint checks a repository's agent instruction files ([#1079](https://github.com/CedarLoom/cedarloom/issues/1079)) ([072fcee](https://github.com/CedarLoom/cedarloom/commit/072fceeec3df65f8d2a732070284eabaf4370d49))
* **mishaps:** propose a check before more instruction text for a repeated miss ([#1078](https://github.com/CedarLoom/cedarloom/issues/1078)) ([760a609](https://github.com/CedarLoom/cedarloom/commit/760a6092c279e8266f23d92c8a57fcffa57f1371))
* **monitor:** task scores and phase shares in the usage report ([#1049](https://github.com/CedarLoom/cedarloom/issues/1049)) ([9e6329f](https://github.com/CedarLoom/cedarloom/commit/9e6329f8297d5b305d17fc2cccc857bb8d6d0a09))
* **pipeline:** a runner, a job folder and a closed outcome union, with the issue and worktree steps ([#1071](https://github.com/CedarLoom/cedarloom/issues/1071)) ([6b57c36](https://github.com/CedarLoom/cedarloom/commit/6b57c36b1fb80b9a8617f10ff1bc4d70fb827e90))
* **pipeline:** one module reads a ready issue into a trusted value ([#1057](https://github.com/CedarLoom/cedarloom/issues/1057)) ([28cbf01](https://github.com/CedarLoom/cedarloom/commit/28cbf01a1d8e82bc168b77fabde34459981189a5))
* **rules:** organization instruction layer with defined precedence ([#1085](https://github.com/CedarLoom/cedarloom/issues/1085)) ([da5e541](https://github.com/CedarLoom/cedarloom/commit/da5e541bbe6b9ee2d88032493b080a4b20192360))
* **watcher:** a durable task record from claim to merge, per phase ([#1045](https://github.com/CedarLoom/cedarloom/issues/1045)) ([abc16bd](https://github.com/CedarLoom/cedarloom/commit/abc16bdc9cd4111005dd0c6baaaab7f3f8284195))
* **watcher:** balanced routing sends each run to the host with the most room for its grade ([#1056](https://github.com/CedarLoom/cedarloom/issues/1056)) ([4add4a4](https://github.com/CedarLoom/cedarloom/commit/4add4a4e7d569c0dc3256509a54015e24c061ba2))
* **watcher:** name the blocking rule in todo, and post a held thread follow-up on the pull request ([#1041](https://github.com/CedarLoom/cedarloom/issues/1041)) ([d00a4a3](https://github.com/CedarLoom/cedarloom/commit/d00a4a36f5695abc2d5299b3b8d5223b101349e9))
* **watcher:** parked work opens a draft pull request, and an issue whose worker still runs never goes to the owner ([#1054](https://github.com/CedarLoom/cedarloom/issues/1054)) ([fecb450](https://github.com/CedarLoom/cedarloom/commit/fecb45061c36b20dc6b41840d8c79df6641ad14e))
* **watcher:** per-host usage lines, from cswap when installed, else the machine config ([#1026](https://github.com/CedarLoom/cedarloom/issues/1026)) ([72046f9](https://github.com/CedarLoom/cedarloom/commit/72046f9625fcf616f829a96090239d31c1337656))
* **watcher:** scheduled runs start by time or merges, after ready work, one per repository at a time ([#1061](https://github.com/CedarLoom/cedarloom/issues/1061)) ([61ea038](https://github.com/CedarLoom/cedarloom/commit/61ea0387179e18da5b200ecb653c85a4441dbd45))
* **watcher:** the daily cleanup removes stopped worker containers and the images built for them ([#1070](https://github.com/CedarLoom/cedarloom/issues/1070)) ([de0bb43](https://github.com/CedarLoom/cedarloom/commit/de0bb438d05a83f286f75806239b33636e6022ee))
* **watcher:** worker and open pull request limits per owner and repository, with defaults by priority ([#1044](https://github.com/CedarLoom/cedarloom/issues/1044)) ([e19d25f](https://github.com/CedarLoom/cedarloom/commit/e19d25f777e41b5cc60b3e35c87cca695fb97df2))
* **workflow:** UI pull requests attach before and after screenshots of each changed view ([#1043](https://github.com/CedarLoom/cedarloom/issues/1043)) ([5f5ebb5](https://github.com/CedarLoom/cedarloom/commit/5f5ebb58eec1b7990f5d8471377619277010ea16))


### Bug Fixes

* **cedarloom:** headless workers keep subagents in the foreground, and the plain runtime resumes one stopped mid-subagent ([#1062](https://github.com/CedarLoom/cedarloom/issues/1062)) ([7e9858d](https://github.com/CedarLoom/cedarloom/commit/7e9858dcc915ec964e3e849b0600492a118d0081))
* **cli:** doctor reports unreadable rulesets on GitHub Free as a note ([#1055](https://github.com/CedarLoom/cedarloom/issues/1055)) ([e8ba248](https://github.com/CedarLoom/cedarloom/commit/e8ba248bc6cf9c534e10e630afe86f16461bfa46))
* **hooks:** a hook that cannot load its config reports it, and the guard fails closed ([#1047](https://github.com/CedarLoom/cedarloom/issues/1047)) ([7c77dd1](https://github.com/CedarLoom/cedarloom/commit/7c77dd1767beb2416d4cca6066b088d055de380e))
* **watcher:** a conflict follow-up no longer moves the review text baseline ([#1040](https://github.com/CedarLoom/cedarloom/issues/1040)) ([f57bc66](https://github.com/CedarLoom/cedarloom/commit/f57bc662bde631c35eb3519288b88eea7e094832))
* **watcher:** add the missing Closes line to a worker's pull request before it merges ([#1052](https://github.com/CedarLoom/cedarloom/issues/1052)) ([9cc23bd](https://github.com/CedarLoom/cedarloom/commit/9cc23bdf78b44c7b37154462916b4a13b3528bbe))
* **watcher:** delete a pull request's event subscription when its listener stops ([#1042](https://github.com/CedarLoom/cedarloom/issues/1042)) ([3d6a100](https://github.com/CedarLoom/cedarloom/commit/3d6a10084c40f8d6421d7e44175f5a0c0e3be045))
* **watcher:** Orca, T3 Code and Paseo refuse a Codex worker while the hook trust is stale ([#1066](https://github.com/CedarLoom/cedarloom/issues/1066)) ([42333ca](https://github.com/CedarLoom/cedarloom/commit/42333cafbc5d20710b83e2b9ccf643a643090a5b))
* **watcher:** tests pin the merge execution, and the pipeline folder joins the owner-only paths ([#1048](https://github.com/CedarLoom/cedarloom/issues/1048)) ([eaab846](https://github.com/CedarLoom/cedarloom/commit/eaab8466abd4453db9c35292210e5f642ab94c2d))
* **workflow:** agents fill the owner's default pull request template and its Closes line ([#1064](https://github.com/CedarLoom/cedarloom/issues/1064)) ([acad212](https://github.com/CedarLoom/cedarloom/commit/acad212390289784429f34f538dacfc01a44ca29))

## [0.25.0](https://github.com/CedarLoom/cedarloom/compare/cedarloom-v0.24.0...cedarloom-v0.25.0) (2026-12-09)


### Features

* **bench:** baseline rates of the watcher's recorded runs ([#1017](https://github.com/CedarLoom/cedarloom/issues/1017)) ([8f39448](https://github.com/CedarLoom/cedarloom/commit/8f39448ef4f80c274e59ed37310daa41deada94f))
* **cli:** the cedarloom command runs the plugin install of the host pluginHost names ([#1023](https://github.com/CedarLoom/cedarloom/issues/1023)) ([6bf7d16](https://github.com/CedarLoom/cedarloom/commit/6bf7d1648469a2c3d51f05c99eca67d06f108b17))
* **watcher:** a follow-up that left the same head or the same failure goes to the owner ([#1018](https://github.com/CedarLoom/cedarloom/issues/1018)) ([740ebc5](https://github.com/CedarLoom/cedarloom/commit/740ebc5cd2764c3210b0d0db1dfb91f2bca0a236))

## [0.24.0](https://github.com/CedarLoom/cedarloom/compare/cedarloom-v0.23.0...cedarloom-v0.24.0) (2026-12-09)


### ⚠ BREAKING CHANGES

* **watcher:** enabled false on a watch entry switches a repository off, in place of watch.exclude ([#1010](https://github.com/CedarLoom/cedarloom/issues/1010))
* **watcher:** one start order across repositories by priority, and a local issue queue ([#1006](https://github.com/CedarLoom/cedarloom/issues/1006))

### Features

* **bench:** a campaign stops at the usage lines and after 20 runs ([#1007](https://github.com/CedarLoom/cedarloom/issues/1007)) ([1195b11](https://github.com/CedarLoom/cedarloom/commit/1195b1121bbd7e6283fe7fff5b3c8b93f66bfd39))
* **cl-monitor:** the report page filters by host ([#1001](https://github.com/CedarLoom/cedarloom/issues/1001)) ([9f76fa4](https://github.com/CedarLoom/cedarloom/commit/9f76fa4d644ba55a2474edb8dee63107672f9027))
* **cli:** cedarloom update also updates the cedarloom command ([#986](https://github.com/CedarLoom/cedarloom/issues/986)) ([ef3e61c](https://github.com/CedarLoom/cedarloom/commit/ef3e61c41a0f64b215c54f66365f8c7c559196ab))
* **setup:** a basic setup by default, full and per-section setup on request ([#987](https://github.com/CedarLoom/cedarloom/issues/987)) ([15afc82](https://github.com/CedarLoom/cedarloom/commit/15afc82ff347c8d797c1b2a4a9b97b65dd53d9b7))
* **setup:** Antigravity stays on the host with the dev container ([#1008](https://github.com/CedarLoom/cedarloom/issues/1008)) ([10142c1](https://github.com/CedarLoom/cedarloom/commit/10142c19b602095679e1abce1919d08957f17b69))
* **setup:** setup and config compare know the OpenCode host ([#1014](https://github.com/CedarLoom/cedarloom/issues/1014)) ([dce4418](https://github.com/CedarLoom/cedarloom/commit/dce4418d1c31eaef1b0ae5ddcee8a9a62d101dfa))
* **watcher:** a red default branch gets a fix worker first and its fix merges by the normal rules ([#989](https://github.com/CedarLoom/cedarloom/issues/989)) ([d12e391](https://github.com/CedarLoom/cedarloom/commit/d12e391a2d23422676040799ebff08ae36812315))
* **watcher:** a supervisor restarts a killed watcher and logs how it ended ([#988](https://github.com/CedarLoom/cedarloom/issues/988)) ([a0d58fc](https://github.com/CedarLoom/cedarloom/commit/a0d58fc2b49e611afeee2fcc2a178f638ddb65bd))
* **watcher:** enabled false on a watch entry switches a repository off, in place of watch.exclude ([#1010](https://github.com/CedarLoom/cedarloom/issues/1010)) ([8b02c29](https://github.com/CedarLoom/cedarloom/commit/8b02c29ffccfbee80b3c680c87546e8b069bdaaf))
* **watcher:** one start order across repositories by priority, and a local issue queue ([#1006](https://github.com/CedarLoom/cedarloom/issues/1006)) ([00bf01b](https://github.com/CedarLoom/cedarloom/commit/00bf01b8b7c15f6cbfeded1ed365aa90c976d390))
* **watcher:** opt-in heartbeat URL pinged after each poll ([#985](https://github.com/CedarLoom/cedarloom/issues/985)) ([c5a99da](https://github.com/CedarLoom/cedarloom/commit/c5a99da72dcd9ff970c73ea8faaf8ca91c4882cd))
* **watcher:** the queue command shows every next start in order, any cl:p&lt;number&gt; ranks ([#1016](https://github.com/CedarLoom/cedarloom/issues/1016)) ([e31cdb7](https://github.com/CedarLoom/cedarloom/commit/e31cdb7fb16cfde819fa0cdb3aa7ec78c478d98e))


### Bug Fixes

* **guard:** read a here-document body that feeds a non-shell program as data ([#990](https://github.com/CedarLoom/cedarloom/issues/990)) ([cd28798](https://github.com/CedarLoom/cedarloom/commit/cd28798c917bed4f66b5d6611171e854674cf6e7))
* **review:** command reviewers get their input through a pipe into sh -c ([#982](https://github.com/CedarLoom/cedarloom/issues/982)) ([b7e6930](https://github.com/CedarLoom/cedarloom/commit/b7e6930d75414e99cf79ce066509c09b32d79d21))

## [0.23.0](https://github.com/CedarLoom/cedarloom/compare/cedarloom-v0.22.0...cedarloom-v0.23.0) (2026-12-09)


### ⚠ BREAKING CHANGES

* audit fix applies audit findings, replacing debloat and improve ([#906](https://github.com/CedarLoom/cedarloom/issues/906))
* **scout:** list uncovered dependencies each run, with required and proposed sources ([#971](https://github.com/CedarLoom/cedarloom/issues/971))

### Features

* **adapters:** cleanup removes a worker's dev containers with its worktree ([#896](https://github.com/CedarLoom/cedarloom/issues/896)) ([481e0b6](https://github.com/CedarLoom/cedarloom/commit/481e0b60c6f159930b2b17b7ec00032df1833b24))
* audit fix applies audit findings, replacing debloat and improve ([#906](https://github.com/CedarLoom/cedarloom/issues/906)) ([511d8a5](https://github.com/CedarLoom/cedarloom/commit/511d8a57790a978b5f1b8abc325f84a5dfcb1491))
* **rules:** an issue clarity check, and reuse, owner, layer, stack and leftover checks ([#909](https://github.com/CedarLoom/cedarloom/issues/909)) ([5ceea52](https://github.com/CedarLoom/cedarloom/commit/5ceea52d353ddd35116ba521e2d5d3a21c85d9cd))
* **scout:** list uncovered dependencies each run, with required and proposed sources ([#971](https://github.com/CedarLoom/cedarloom/issues/971)) ([3732de7](https://github.com/CedarLoom/cedarloom/commit/3732de700ae3eb2af5f6a3ad5e5b99e195cd6010))
* **site:** the shared top bar lists Home, Workflow, CLI, Directory, Orca plugins and App, and the CLI gets a page ([#968](https://github.com/CedarLoom/cedarloom/issues/968)) ([9d4e9da](https://github.com/CedarLoom/cedarloom/commit/9d4e9dae277a15b3f928767467def250eb75d489))
* **watcher:** headless workers keep their JSON output and usage, and every host runs the coordinator and the assistant ([#891](https://github.com/CedarLoom/cedarloom/issues/891)) ([8169564](https://github.com/CedarLoom/cedarloom/commit/8169564f2453fad47bf980f74313dab8ebb5c5de))
* **watcher:** machine checks for Podman, reported locally and opt-in through ntfy ([#889](https://github.com/CedarLoom/cedarloom/issues/889)) ([fcb781a](https://github.com/CedarLoom/cedarloom/commit/fcb781a3b662c86947d36e63e54432fd4d4376c9))
* **watcher:** open pull requests first, ready issues by priority, at most 5 open and 2 new per repository ([#944](https://github.com/CedarLoom/cedarloom/issues/944)) ([e8ba6ef](https://github.com/CedarLoom/cedarloom/commit/e8ba6effa6536f48d5a36dc2c98b9d0ba53c4949))


### Bug Fixes

* **report:** the project picker lists repositories, not their worktree folders ([#976](https://github.com/CedarLoom/cedarloom/issues/976)) ([537affe](https://github.com/CedarLoom/cedarloom/commit/537affe706fc44680565b71cbc1d0994eaad1d1b))
* **worker:** push before a long wait and wait in the foreground with a timeout ([#978](https://github.com/CedarLoom/cedarloom/issues/978)) ([49231ed](https://github.com/CedarLoom/cedarloom/commit/49231ed20acc50d2c0c3a27620ce83b59775f236))

## [0.22.0](https://github.com/CedarLoom/cedarloom/compare/cedarloom-v0.21.0...cedarloom-v0.22.0) (2026-12-09)


### ⚠ BREAKING CHANGES

* **antigravity:** Antigravity installs the plugin folder with one command ([#890](https://github.com/CedarLoom/cedarloom/issues/890))
* **config:** model roles name a grade that a per-host table maps to model and effort ([#941](https://github.com/CedarLoom/cedarloom/issues/941))
* cedarloom report replaces the report skill ([#905](https://github.com/CedarLoom/cedarloom/issues/905))
* **monitor:** the usage scan and report group sessions by repository ([#908](https://github.com/CedarLoom/cedarloom/issues/908))
* **watcher:** Codex and Antigravity workers in every runtime ([#883](https://github.com/CedarLoom/cedarloom/issues/883))
* **config:** declarative watcher switches replace level and readyLabel ([#921](https://github.com/CedarLoom/cedarloom/issues/921))
* **cli:** cedarloom doctor lists the skill findings, and the skillset skill goes ([#907](https://github.com/CedarLoom/cedarloom/issues/907))

### Features

* **antigravity:** Antigravity installs the plugin folder with one command ([#890](https://github.com/CedarLoom/cedarloom/issues/890)) ([9ea1dc3](https://github.com/CedarLoom/cedarloom/commit/9ea1dc324fe9dc1489d58f78a723a67d43ccedcb))
* **backlog:** set GitHub's blocked-by relationship for issue dependencies ([#920](https://github.com/CedarLoom/cedarloom/issues/920)) ([c451ece](https://github.com/CedarLoom/cedarloom/commit/c451ece4db5a807a9dec7f352c8a5a34f2f982bb))
* cedarloom report replaces the report skill ([#905](https://github.com/CedarLoom/cedarloom/issues/905)) ([527d16b](https://github.com/CedarLoom/cedarloom/commit/527d16b32a877ef318b38966591871f38eade434))
* **cli:** cedarloom doctor lists the skill findings, and the skillset skill goes ([#907](https://github.com/CedarLoom/cedarloom/issues/907)) ([8f86cd0](https://github.com/CedarLoom/cedarloom/commit/8f86cd0e68b02a5dcdc9451d64d8765e0d527481))
* **cli:** cedarloom overview shows the watcher's work, open pull requests and recent merges ([#948](https://github.com/CedarLoom/cedarloom/issues/948)) ([f8c7e59](https://github.com/CedarLoom/cedarloom/commit/f8c7e59a06f42b731ea1aca025e940e976dbb6b8))
* **config:** declarative watcher switches replace level and readyLabel ([#921](https://github.com/CedarLoom/cedarloom/issues/921)) ([61f20d3](https://github.com/CedarLoom/cedarloom/commit/61f20d374a1aaf2c4ef9b5aa9dbb0313c73ac7ec))
* **config:** model roles name a grade that a per-host table maps to model and effort ([#941](https://github.com/CedarLoom/cedarloom/issues/941)) ([249e028](https://github.com/CedarLoom/cedarloom/commit/249e0283d15129d37421d1f1dcae864c48c84de9))
* **monitor:** the usage scan and report group sessions by repository ([#908](https://github.com/CedarLoom/cedarloom/issues/908)) ([52b746c](https://github.com/CedarLoom/cedarloom/commit/52b746cd5c9a5e724309be1d159e665ff7da4a32))
* **plugin:** OpenCode host with skills, agents, working rules, guard and away ([#925](https://github.com/CedarLoom/cedarloom/issues/925)) ([f10b2d6](https://github.com/CedarLoom/cedarloom/commit/f10b2d6653383d61a8990074e5e1ca5725dea6b0))
* **report:** a shareable summary Markdown and a merge command for summaries from many users ([#914](https://github.com/CedarLoom/cedarloom/issues/914)) ([ca19ffa](https://github.com/CedarLoom/cedarloom/commit/ca19ffac0e5c0cf01d421c90c338b1187e7c9d67))
* **setup:** dev containers start with core dumps off, and setup warns about a Podman machine without Rosetta ([#888](https://github.com/CedarLoom/cedarloom/issues/888)) ([13374b3](https://github.com/CedarLoom/cedarloom/commit/13374b3d6508fd02b3afe62bafa91053223950f9))
* **watcher:** Codex and Antigravity workers in every runtime ([#883](https://github.com/CedarLoom/cedarloom/issues/883)) ([b1bc74d](https://github.com/CedarLoom/cedarloom/commit/b1bc74d1c582cf4f485298de74105fb8c28e880c))
* **watcher:** daily cleanup removes job folders that jobs.json no longer lists ([#911](https://github.com/CedarLoom/cedarloom/issues/911)) ([94c0056](https://github.com/CedarLoom/cedarloom/commit/94c0056df81a6efe08ad984bdd40f539de1f1e68))
* **watcher:** daily cleanup removes merged Claude Code agent worktrees ([#913](https://github.com/CedarLoom/cedarloom/issues/913)) ([95bf919](https://github.com/CedarLoom/cedarloom/commit/95bf919df70b4213472354f860d75d7e3f67ad49))
* **watcher:** daily cleanup removes old session scratch folders and dependency folders of kept jobs ([#924](https://github.com/CedarLoom/cedarloom/issues/924)) ([a366f2d](https://github.com/CedarLoom/cedarloom/commit/a366f2daa4e598f80bd042f1ec8c7214572899ad))
* **watcher:** free a merged pull request's job and containers in the same poll ([#959](https://github.com/CedarLoom/cedarloom/issues/959)) ([365e1ec](https://github.com/CedarLoom/cedarloom/commit/365e1ecb9e0c370f224947f385a50277e50d195a))
* **watcher:** hot files hold ready issues and park workers, overlap-free issues start first ([#949](https://github.com/CedarLoom/cedarloom/issues/949)) ([26ce6e9](https://github.com/CedarLoom/cedarloom/commit/26ce6e90af57a91a0e9792a7c57f238795ea46c6))
* **watcher:** read the signed-in Claude account's usage without cswap ([#918](https://github.com/CedarLoom/cedarloom/issues/918)) ([a5812a4](https://github.com/CedarLoom/cedarloom/commit/a5812a4eb6a994b5c8c2dc1742e0eef24a7787ca))
* **watcher:** rerun a red default branch once when its runs failed outside the code ([#887](https://github.com/CedarLoom/cedarloom/issues/887)) ([3143e6b](https://github.com/CedarLoom/cedarloom/commit/3143e6b098c12e257ee79eb2b05c153a17231f0e))
* **watcher:** worktreesBesideClone puts job worktrees beside the clone ([#912](https://github.com/CedarLoom/cedarloom/issues/912)) ([b8b180e](https://github.com/CedarLoom/cedarloom/commit/b8b180e3ea76bb87f341eed57c4162ea35e5d936))


### Bug Fixes

* **adapters:** accept a pull request number as pr in result.json ([#942](https://github.com/CedarLoom/cedarloom/issues/942)) ([e39230e](https://github.com/CedarLoom/cedarloom/commit/e39230eec3f44e33255f6191a2cf05b1b93c24a5))
* **cli:** config compare finds a stale Codex hook trust ([#940](https://github.com/CedarLoom/cedarloom/issues/940)) ([47cc039](https://github.com/CedarLoom/cedarloom/commit/47cc039263130ecfc25162e185681d39112d8faa))
* **report:** keep a long project list inside the page column ([#943](https://github.com/CedarLoom/cedarloom/issues/943)) ([786360b](https://github.com/CedarLoom/cedarloom/commit/786360b390b12bdafaef4766147db9bef2afc576))
* **watcher:** give each plain and terminal worker its own Compose project ([#939](https://github.com/CedarLoom/cedarloom/issues/939)) ([b74ba33](https://github.com/CedarLoom/cedarloom/commit/b74ba33d7661220fd296ccfffa0d5b7129290337))
* **watcher:** log why the watcher process ended, and show it in status ([#917](https://github.com/CedarLoom/cedarloom/issues/917)) ([99bfd21](https://github.com/CedarLoom/cedarloom/commit/99bfd210e8ec00e41efbef240e0de5bd9e5d17ba))
* **watcher:** stop on a GitHub rate limit without a retry loop ([#892](https://github.com/CedarLoom/cedarloom/issues/892)) ([0492017](https://github.com/CedarLoom/cedarloom/commit/0492017857fc2ec5794f046658eaa4b79ca42c68))

## [0.21.0](https://github.com/CedarLoom/cedarloom/compare/cedarloom-v0.20.0...cedarloom-v0.21.0) (2026-12-08)


### ⚠ BREAKING CHANGES

* **monitor:** the usage scan reads Codex and Antigravity sessions besides Claude Code ([#874](https://github.com/CedarLoom/cedarloom/issues/874))
* **config:** a model role is a ranked list of host, model and effort candidates ([#856](https://github.com/CedarLoom/cedarloom/issues/856))

### Features

* **cedarloom:** host notes per host, host-neutral shared text, and away on Antigravity ([#854](https://github.com/CedarLoom/cedarloom/issues/854)) ([6254d5f](https://github.com/CedarLoom/cedarloom/commit/6254d5fbe2a9e38ce07999f91655e09ae7dfd0d5))
* **config:** a model role is a ranked list of host, model and effort candidates ([#856](https://github.com/CedarLoom/cedarloom/issues/856)) ([6ad775c](https://github.com/CedarLoom/cedarloom/commit/6ad775cf1d306a2cca199aef4967b4228f619eab))
* **monitor:** the usage scan reads Codex and Antigravity sessions besides Claude Code ([#874](https://github.com/CedarLoom/cedarloom/issues/874)) ([b5deb46](https://github.com/CedarLoom/cedarloom/commit/b5deb46d09f9e3e0e32f0a7eeeac9bb8432ffb8e))
* **setup:** detect agy and offer Antigravity as a selectable agent ([#858](https://github.com/CedarLoom/cedarloom/issues/858)) ([86339e0](https://github.com/CedarLoom/cedarloom/commit/86339e085f37a8c567f3fd268df068f297c3ab1b))
* **setup:** setup finds the hosts and proposes role candidates with fallbacks ([#859](https://github.com/CedarLoom/cedarloom/issues/859)) ([37f3d1d](https://github.com/CedarLoom/cedarloom/commit/37f3d1d39cbed3174792e08e0eb99cfcb8b20a92))
* **watcher:** a running coordinator takes no worker-cap slot ([#863](https://github.com/CedarLoom/cedarloom/issues/863)) ([9da0aff](https://github.com/CedarLoom/cedarloom/commit/9da0affdfd0040c5a2cd922639c0d4886a5a989e))
* **watcher:** usage room per host, account and model from each host's own reader ([#861](https://github.com/CedarLoom/cedarloom/issues/861)) ([1208194](https://github.com/CedarLoom/cedarloom/commit/1208194c9ac190fedff2ef51feab4feee91eeafd))


### Bug Fixes

* **guard:** read redirections by shell rules and refuse gh release new ([#879](https://github.com/CedarLoom/cedarloom/issues/879)) ([69dea8c](https://github.com/CedarLoom/cedarloom/commit/69dea8c755b96f2fe20fd5775dab103aa06c787e))
* **watcher:** the host capacity check counts Antigravity sessions ([#880](https://github.com/CedarLoom/cedarloom/issues/880)) ([74d3676](https://github.com/CedarLoom/cedarloom/commit/74d3676772a019a34eb0b9eb708626c0b888825d))

## [0.20.0](https://github.com/CedarLoom/cedarloom/compare/cedarloom-v0.19.0...cedarloom-v0.20.0) (2026-12-08)


### ⚠ BREAKING CHANGES

* **config:** trustedAuthors adds up over the config layers ([#842](https://github.com/CedarLoom/cedarloom/issues/842))
* **cedarloom:** host limit uses fixed 5-hour and 7-day switch lines without pacing ([#791](https://github.com/CedarLoom/cedarloom/issues/791))

### Features

* **cedarloom:** host limit uses fixed 5-hour and 7-day switch lines without pacing ([#791](https://github.com/CedarLoom/cedarloom/issues/791)) ([f36d85c](https://github.com/CedarLoom/cedarloom/commit/f36d85c30e1af65e2192434f5083beef43fe5803))
* **ci:** one check command for the changed-files check ([#793](https://github.com/CedarLoom/cedarloom/issues/793)) ([cbe9edc](https://github.com/CedarLoom/cedarloom/commit/cbe9edcd4b34694b046d20450d74354819f4c808))
* **cli:** cedarloom todo lists the owner's open steps and writes one script for them ([#839](https://github.com/CedarLoom/cedarloom/issues/839)) ([eeec6d3](https://github.com/CedarLoom/cedarloom/commit/eeec6d3f8d5769158ecca921b6d92bb7ddb3361d))
* **cli:** cedarloom update restarts the watcher and keeps its running workers ([#844](https://github.com/CedarLoom/cedarloom/issues/844)) ([749a5e9](https://github.com/CedarLoom/cedarloom/commit/749a5e91227257b9943733630475db31cb3976bd))
* **cli:** config compare prints each host's setup against CedarLoom's suggestions as JSON ([#838](https://github.com/CedarLoom/cedarloom/issues/838)) ([1ce6a9e](https://github.com/CedarLoom/cedarloom/commit/1ce6a9ed8242c4a170d4460c88b974a95e7d572d))
* **rules:** fit a change into the design it touches, and tests assert behavior ([#792](https://github.com/CedarLoom/cedarloom/issues/792)) ([8483890](https://github.com/CedarLoom/cedarloom/commit/8483890d910df301d2b38cae7995bbc37da42a75))
* **watcher:** a needs-owner pull request gets every follow-up; only the merge stays the owner's ([#798](https://github.com/CedarLoom/cedarloom/issues/798)) ([d5185ee](https://github.com/CedarLoom/cedarloom/commit/d5185ee1080db508fbe1a6792f6036eb648ed3f7))
* **watcher:** CI follow-up brief carries the failed log, infrastructure failures rerun without a session ([#794](https://github.com/CedarLoom/cedarloom/issues/794)) ([e75925e](https://github.com/CedarLoom/cedarloom/commit/e75925ecb5be516c6e163755d2db0e59c653e541))
* **watcher:** request the reviews a pull request needs to merge ([#843](https://github.com/CedarLoom/cedarloom/issues/843)) ([75ae77e](https://github.com/CedarLoom/cedarloom/commit/75ae77ec2cd966ed1372b374babe72a246747baa))
* **workflow:** a docs pass keeps a quick and an in-depth level per topic ([#852](https://github.com/CedarLoom/cedarloom/issues/852)) ([52d26aa](https://github.com/CedarLoom/cedarloom/commit/52d26aaa8ed8bbf3461f7e6a16129c1f3613188c))
* **workflow:** one review-thread command for sessions and the watcher ([#795](https://github.com/CedarLoom/cedarloom/issues/795)) ([247b93b](https://github.com/CedarLoom/cedarloom/commit/247b93b6b2bce60ac210beb241c5cf53445139af))


### Bug Fixes

* **config:** trustedAuthors adds up over the config layers ([#842](https://github.com/CedarLoom/cedarloom/issues/842)) ([968376c](https://github.com/CedarLoom/cedarloom/commit/968376cbdcc027ef70151b85e1f25915feda4e57))
* **watcher:** a job whose job folder is gone frees its slot instead of counting as running ([#781](https://github.com/CedarLoom/cedarloom/issues/781)) ([3cb73d7](https://github.com/CedarLoom/cedarloom/commit/3cb73d7611eec839fb89858e48df21deb6f76be7))
* **watcher:** a worker with a pull request but no readable result file ends done ([#788](https://github.com/CedarLoom/cedarloom/issues/788)) ([6ce94eb](https://github.com/CedarLoom/cedarloom/commit/6ce94eb2c958a192a2540431dcec433d4914f81f))
* **watcher:** skip a repository with no commits with one log line per run ([#790](https://github.com/CedarLoom/cedarloom/issues/790)) ([4ffa1c2](https://github.com/CedarLoom/cedarloom/commit/4ffa1c2ba3d4234f11662daac948cd2a975ba0b2))
* **watcher:** skip handled jobs in stop and cycle, mark already-ended workers ended ([#783](https://github.com/CedarLoom/cedarloom/issues/783)) ([1f12001](https://github.com/CedarLoom/cedarloom/commit/1f120018be6f56ab8cb03623541226f5295fc1f1))

## [0.19.0](https://github.com/CedarLoom/cedarloom/compare/cedarloom-v0.18.0...cedarloom-v0.19.0) (2026-12-07)


### Features

* **cedarloom:** Codex guard and Antigravity plugin from one source ([#741](https://github.com/CedarLoom/cedarloom/issues/741)) ([1410833](https://github.com/CedarLoom/cedarloom/commit/1410833b07c7404567cf6ea3047d0a2a69592baa))
* **cedarloom:** scout reports what the tools and dependencies a repository builds on changed ([#762](https://github.com/CedarLoom/cedarloom/issues/762)) ([d4a8ffb](https://github.com/CedarLoom/cedarloom/commit/d4a8ffbee86dc06eec41927dd510ec4304594a8b))
* **cedarloom:** session features on Codex and Antigravity from the Claude Code files ([#753](https://github.com/CedarLoom/cedarloom/issues/753)) ([7174e6c](https://github.com/CedarLoom/cedarloom/commit/7174e6cb86b7017b73b8e84902335ede54884272))
* **cedarloom:** workers commit signed, and the watcher re-signs a pull request that a signature rule blocks ([#731](https://github.com/CedarLoom/cedarloom/issues/731)) ([c2395f0](https://github.com/CedarLoom/cedarloom/commit/c2395f05d1102effdfe1469efaf72a8534744ce3))
* **cli:** cedarloom doctor checks the Claude Code version, cswap and free disk, with --json ([#758](https://github.com/CedarLoom/cedarloom/issues/758)) ([459ed22](https://github.com/CedarLoom/cedarloom/commit/459ed22fa67a24daba3c3da5d40c9d05094eec70))
* **site:** enforced-by-code table, concept questions, llms.txt, tested-on line and an accessibility check ([#752](https://github.com/CedarLoom/cedarloom/issues/752)) ([cc4856b](https://github.com/CedarLoom/cedarloom/commit/cc4856b1500fb2aee479c939fe7111ea92ee8aca))
* **site:** one top bar for every CedarLoom site, with the site's pages in the sidebar ([#754](https://github.com/CedarLoom/cedarloom/issues/754)) ([a284b31](https://github.com/CedarLoom/cedarloom/commit/a284b318977d8b723590d40f86a343fba2de24d1))
* **skillset:** list installed skills, subagents and MCP servers unused for 30 days ([#751](https://github.com/CedarLoom/cedarloom/issues/751)) ([fa45042](https://github.com/CedarLoom/cedarloom/commit/fa4504271f693945d4fa1c356d8fda1a365d3416))


### Bug Fixes

* **cedarloom:** the dependency pass numbers its groups in the order of its list ([#737](https://github.com/CedarLoom/cedarloom/issues/737)) ([feb2eb7](https://github.com/CedarLoom/cedarloom/commit/feb2eb7a7facbc0e7f6f1178ef48f77630945e69))
* **maintain:** the dependency pass names a risk class, not a removed depth tier ([#733](https://github.com/CedarLoom/cedarloom/issues/733)) ([216f995](https://github.com/CedarLoom/cedarloom/commit/216f9950e4d76b4fffab1b3fe085182ced65f9ca))
* **site:** the shared top bar names the CedarLoom plugin site Workflow ([#756](https://github.com/CedarLoom/cedarloom/issues/756)) ([e06ee70](https://github.com/CedarLoom/cedarloom/commit/e06ee70147ec42fbe8b8436a9072a2296cda141c))

## [0.18.0](https://github.com/CedarLoom/cedarloom/compare/cedarloom-v0.17.0...cedarloom-v0.18.0) (2026-12-07)


### Features

* **cedarloom:** run workers in Paseo ([#743](https://github.com/CedarLoom/cedarloom/issues/743)) ([3eb793d](https://github.com/CedarLoom/cedarloom/commit/3eb793d276ae0d8ef70fcfc09040b14d8684657c))

## [0.17.0](https://github.com/CedarLoom/cedarloom/compare/cedarloom-v0.16.0...cedarloom-v0.17.0) (2026-12-07)


### ⚠ BREAKING CHANGES

* **cl-workflow:** configurable reviewers, one or more per tool and model
* **cl-orchestration:** owner-only paths narrowed to what leaks secrets, steers agents or changes merging
* **site:** the watcher now merges changes to the rest of .github (such as .github/scripts and issue templates) and to .claude-plugin manifests by its normal rules; list a path in sensitivePaths to keep it owner-only.
* rename four skills so each starts by its short name, and fail the lint on name clashes
* **cl-orchestration:** the skills plan, review (the mishap log), skills and monitor-report are now spec, mishaps, skillset and report (/spec, /mishaps, /skillset, /report; /cedarloom:<name>, Codex $cedarloom:<name>).
* one cedarloom plugin, features switched in cedarloom.json ([#698](https://github.com/CedarLoom/cedarloom/issues/698))
* **cl-repo:** the token budget measures only text agents load, CI trims pull request checks ([#704](https://github.com/CedarLoom/cedarloom/issues/704))
* adapters start the worker on the build role's model and effort ([#703](https://github.com/CedarLoom/cedarloom/issues/703))

### Features

* adapters start the worker on the build role's model and effort ([#703](https://github.com/CedarLoom/cedarloom/issues/703)) ([c99c8fc](https://github.com/CedarLoom/cedarloom/commit/c99c8fcb568899f413697ef15b9d565aa949fd5c))
* **bench:** compare four Claude Code arms on replayed tasks by pass, tokens, cost and time ([#707](https://github.com/CedarLoom/cedarloom/issues/707)) ([2c66410](https://github.com/CedarLoom/cedarloom/commit/2c66410c05af3d30f6f72d77681219df45f757e3))
* **bench:** eight replayed pull requests as the first task set ([#723](https://github.com/CedarLoom/cedarloom/issues/723)) ([21fcb14](https://github.com/CedarLoom/cedarloom/commit/21fcb145c515e7fab1b9ad17fb53c0be304710b6))
* **brand:** capability list for the CedarLoom Directory fit labels ([#693](https://github.com/CedarLoom/cedarloom/issues/693)) ([bc04e3f](https://github.com/CedarLoom/cedarloom/commit/bc04e3f70026b98c7811005640749eebeda46111))
* **brand:** one token source for the CedarLoom sites ([#697](https://github.com/CedarLoom/cedarloom/issues/697)) ([ea37ff0](https://github.com/CedarLoom/cedarloom/commit/ea37ff0f6b01cf278e20960f6de62cdb9984229a))
* **cl-monitor:** mishap trends and before and after rates as JSON ([#657](https://github.com/CedarLoom/cedarloom/issues/657)) ([814fd2e](https://github.com/CedarLoom/cedarloom/commit/814fd2e85e2e771bac4b8c9817d124fcd690e280))
* **cl-monitor:** the report page filters by project ([#725](https://github.com/CedarLoom/cedarloom/issues/725)) ([ebd2b53](https://github.com/CedarLoom/cedarloom/commit/ebd2b533869ab55198c944ca5664ce3f19361322))
* **cl-monitor:** the report page shows worker outcomes per day and the merge rate ([#728](https://github.com/CedarLoom/cedarloom/issues/728)) ([75acf1f](https://github.com/CedarLoom/cedarloom/commit/75acf1f1d96af53631882a64eb5452564a626e40))
* **cl-monitor:** the usage report writes a chart page ([#691](https://github.com/CedarLoom/cedarloom/issues/691)) ([c1c6119](https://github.com/CedarLoom/cedarloom/commit/c1c6119b36ebfd538d2e2ad5f4faf51f9ad87567))
* **cl-orchestration:** a 2-hour time limit for follow-up and fix workers ([#702](https://github.com/CedarLoom/cedarloom/issues/702)) ([f81e1be](https://github.com/CedarLoom/cedarloom/commit/f81e1bed8d387baa4d1732d020d83bac85349a16))
* **cl-orchestration:** owner-only paths narrowed to what leaks secrets, steers agents or changes merging ([b1a8791](https://github.com/CedarLoom/cedarloom/commit/b1a8791a0dbb2074497654e341d34b3b4cca9d64))
* **cl-orchestration:** the host limit leaves out accounts that are off in cswap ([#710](https://github.com/CedarLoom/cedarloom/issues/710)) ([0318ec2](https://github.com/CedarLoom/cedarloom/commit/0318ec2d9b8add6461b1e1893ae8f22a286413d3))
* **cl-orchestration:** the watcher merges nothing while the default branch is red ([#700](https://github.com/CedarLoom/cedarloom/issues/700)) ([49c0cf6](https://github.com/CedarLoom/cedarloom/commit/49c0cf6c42e0bf7ca60cdaf0dd682eb2b9d8c2a5))
* **cl-orchestration:** the watcher removes a stale cl:session after sessionHours of quiet ([#706](https://github.com/CedarLoom/cedarloom/issues/706)) ([06bc72e](https://github.com/CedarLoom/cedarloom/commit/06bc72e4710de933e24d0bb5791b2a29682fd474))
* **cl-orchestration:** the watcher resolves conflicts on pull requests that wait for the owner ([b1a8791](https://github.com/CedarLoom/cedarloom/commit/b1a8791a0dbb2074497654e341d34b3b4cca9d64))
* **cl-orchestration:** the watcher sends a pull request that weakens tests to the owner ([#705](https://github.com/CedarLoom/cedarloom/issues/705)) ([a2275fe](https://github.com/CedarLoom/cedarloom/commit/a2275fec13166675d323a810ce2be34710c3d6d1))
* **cl-orchestration:** the watcher starts a follow-up for a green pull request blocked by review threads ([b1a8791](https://github.com/CedarLoom/cedarloom/commit/b1a8791a0dbb2074497654e341d34b3b4cca9d64))
* **cl-repo:** /cl-repo:skills reviews installed skills and applies approved changes ([#663](https://github.com/CedarLoom/cedarloom/issues/663)) ([c356ca7](https://github.com/CedarLoom/cedarloom/commit/c356ca7693b06121480d59744e512321d78e5693))
* **cl-repo:** the token budget measures only text agents load, CI trims pull request checks ([#704](https://github.com/CedarLoom/cedarloom/issues/704)) ([4840d52](https://github.com/CedarLoom/cedarloom/commit/4840d522ebd57662ff4e435d8019157573330255))
* **cl-workflow:** configurable reviewers, one or more per tool and model ([b1a8791](https://github.com/CedarLoom/cedarloom/commit/b1a8791a0dbb2074497654e341d34b3b4cca9d64))
* **cli:** cedarloom logs prints and follows the watcher log ([#694](https://github.com/CedarLoom/cedarloom/issues/694)) ([9e3bced](https://github.com/CedarLoom/cedarloom/commit/9e3bced9459462249c45252983782a697d9bc65d))
* one cedarloom plugin, features switched in cedarloom.json ([#698](https://github.com/CedarLoom/cedarloom/issues/698)) ([7fd8d92](https://github.com/CedarLoom/cedarloom/commit/7fd8d925a5c6ead2ab7fd143d8ebc37019c3e479))
* rename four skills so each starts by its short name, and fail the lint on name clashes ([b1a8791](https://github.com/CedarLoom/cedarloom/commit/b1a8791a0dbb2074497654e341d34b3b4cca9d64))
* **site:** design pass on the shared tokens, with note, warning and danger callouts ([#708](https://github.com/CedarLoom/cedarloom/issues/708)) ([d776cce](https://github.com/CedarLoom/cedarloom/commit/d776ccefe4810f107691faf5950ac9dbecbf5c4e))
* **site:** the navbar links the CedarLoom sites from brand/sites.json ([b1a8791](https://github.com/CedarLoom/cedarloom/commit/b1a8791a0dbb2074497654e341d34b3b4cca9d64))


### Bug Fixes

* **cedarloom:** the watcher leaves the changed-file listing and the token budget block to the owner ([#726](https://github.com/CedarLoom/cedarloom/issues/726)) ([423f837](https://github.com/CedarLoom/cedarloom/commit/423f83773da3257708752c1d5034420ba8576fdd))
* **cl-orchestration:** the watcher removes cl:session from the pull request of a worker that ended ([#701](https://github.com/CedarLoom/cedarloom/issues/701)) ([572e649](https://github.com/CedarLoom/cedarloom/commit/572e6497a41ebd70ef394feb05cbfade0c82f94a))
* **cl-orchestration:** the watcher skips a ready issue with an open blocking issue ([#688](https://github.com/CedarLoom/cedarloom/issues/688)) ([f7caa70](https://github.com/CedarLoom/cedarloom/commit/f7caa702e4f4c77e7bb850cee84723708f4eee23))
* **cl-workflow:** the GitHub guard refuses gh auth status with a show-token value ([#653](https://github.com/CedarLoom/cedarloom/issues/653)) ([1a0f6ef](https://github.com/CedarLoom/cedarloom/commit/1a0f6ef8ff84947d0441dd0e7d3ed7203fc9c167))
* **cli:** config set reads an owner/repo name with dots as one key segment ([#699](https://github.com/CedarLoom/cedarloom/issues/699)) ([7b101d8](https://github.com/CedarLoom/cedarloom/commit/7b101d894a61558a22f858606d79cf30c92b7213))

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
