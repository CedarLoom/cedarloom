# fix(cl-orchestration): refuse worker-set git config in the plain adapter's git calls

The plain adapter (`plugins/cl-orchestration/adapter/plain.mts`) runs git through `hookFreeGit`, which turns off hooks but not repository config a worker can set in the shared clone: `filter.<name>` drivers, `core.sshCommand`, credential helpers, `url.*.insteadOf`, and the `ext::` transport. A worker that writes such a setting runs a command inside the adapter's next git call.

Fix: refuse those settings in the repository's own config before each git call, and block the `ext::` transport (`protocol.ext.allow=never`), as the Herdr adapter does (CedarLoom/cedarloom-herdr#1). Add a test that a planted `core.sshCommand` is refused.

Part of CedarLoom/cedarloom#566.

