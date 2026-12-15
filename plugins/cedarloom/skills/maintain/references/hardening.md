# Security and reliability

The [code lens](../../audit/references/code.md) of the audit skill leaves bugs and security holes out; this category reads for them. Each finding names the input or state that fails and the wrong result: no case, no finding. Dependency advisories belong to the dependencies category.

## Security

At each trust boundary (user input, files, the network, the environment, another process, deserialized data), check:

- validation where the data enters;
- injection: shell commands, SQL, templates, paths that can leave their folder;
- unsafe deserialization;
- secrets in code, logs, errors or test fixtures;
- an authorization check on every path to a protected action;
- insecure defaults, and permissions or tokens broader than the task (CI included);
- temporary files created without exclusive mode or with a guessable name.

## Reliability

- Errors swallowed, turned into a default or stripped of their cause on the way up.
- Resources not released on the error path.
- Network or child-process calls without a timeout.
- Retries without a limit, backoff or idempotency.
- Shared state without its lock or ordering.
- Unbounded loops, queues and reads.
- Shutdown that drops work in flight.

## Changes

A fix keeps every existing control. A change to authentication, authorization, secrets or data deletion is its own approved item, of risk class critical. A test pins each fixed defect at the layer that owns it. An agent's security review command (your agent notes) reviews a branch against the default branch, so it checks these changes, not the audit.
