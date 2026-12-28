# CedarLoom integration for second-opinion

Load this reference only when CedarLoom is active. It replaces step 2 of [SKILL.md](../SKILL.md): the owner's config decides who may be asked, and with which model.

1. Run `cedarloom config show --json` in the project's folder. If it fails or its `agents` is no list, say so and ask the user which vendors to use; where nobody answers, ask none.
2. **Vendors:** only those that `ask list` prints and `agents` holds, without your own host. Copilot CLI cannot be asked: name it as left out. One the owner left out stays out, even when its CLI is installed and even when another one drops out. Name those left out in the list you show. Only the user, naming the vendor in this session, overrides this.
3. **Model per vendor:** the first of these that names one.
   - `models.review`: the first candidate with this `agent`. Skip a candidate whose model comes from a vendor that already speaks, such as a Claude model in Antigravity when your host is Claude Code.
   - `models.build`: the same way.
   - Otherwise the CLI's own default.

   A model the user names must be in `agentModels.<agent>.models` or match its `modelPattern`; else say that the config does not allow it.
4. **Usage:** `cedarloom usage --json` holds the last reading per agent. When every account of a vendor is at one of its `lines` and that window's `resetsAt` is still to come, do not ask it, and name it as at its usage limit.
