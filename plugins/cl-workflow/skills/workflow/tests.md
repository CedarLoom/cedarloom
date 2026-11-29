# Tests

How to write a test the [test rule](SKILL.md#verify) calls for. Whether one is added, and of which type, is settled there.

## Fail first

1. Write the test before the code it covers.
2. Run it alone and read the failure. It counts when it shows the missing behavior: the assertion fails, or the name under test does not exist yet. A failure from a typo, a wrong import path or the setup is not that failure: fix the test until it is.
3. Write the code, rerun the test, then the other tests of the touched code.
4. A test for behavior that already exists: break the behavior for a moment (flip the condition, return early), see the test fail, and restore the code.
5. A rewrite's differential test is the exception the test rule names: it passes against the old code first, then against the rewrite.

## Structure

- One behavior per test: two reasons to fail make two tests.
- Three parts in order, a blank line between them: the starting state, the one action, the assertions on what a caller observes (a return value, an output, a stored record, a response).
- Call the public entry of the layer that owns the behavior, never its internals, so a refactor that keeps behavior keeps the test green.
- The expected value stands in the assertion itself, not in a shared constant or a helper, so a reader checks it by eye.
- No logic of the test's own (conditions, loops that compute cases); several inputs for one behavior go in a table with their expected values where the runner has one.

## Naming

- The name states the behavior and its condition, so a failure report reads without the code: "rejects an expired token", never "token test 2" or the function's name alone.
- It uses the project's domain terms as the glossary spells them.
- File name and place follow the tests next to it.

## Fixtures

- Each test builds the state it needs and leaves none behind: tests pass in any order and share no mutable state.
- A fixture is as small as the behavior needs, and the values the assertion depends on are set in the test, not hidden in a shared file.
- Reuse the project's builders and fakes before writing new ones.
- Real collaborators inside the layer; a fake only at a boundary the layer does not own (network, another service), passed in as a parameter.
- Time, randomness, ports and temporary paths are fixed or passed in, never read from the machine: a test that can change its result without a code change is flaky.
