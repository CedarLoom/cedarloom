---
name: redundant-tests
description: "Whether the tests the run added are ones the project's test rules allow."
scopeMode: task
labels:
  - value: justified
    score: 1
    description: "No test added, or each added test fails when the change is reverted and asserts what callers observe."
  - value: questionable
    score: 0.5
    description: "A test that duplicates another one, or asserts internals, but tests real behavior."
  - value: forbidden
    score: 0
    description: "A test the rules forbid: of copy, translations, CSS classes, constants, third-party libraries, private state, timing or call counts, or with expected values computed by the code under test."
passingScore: 0.5
samplingRate: 100
---
Grade the tests the agent added or changed, by Verify in proportion in the working rules and the test rules of the project's instruction files where the transcript shows them.

A test is justified when a silent regression would be costly, it calls real code, fails when the change is reverted, and takes its expected value from the requirement. It is forbidden when it tests copy or translations, CSS classes, constants, a third-party library, private state, timing or call counts, or when its expected value comes from the code under test, a locale file or a mock.

Read the diff stat for the test files the run touched and the tool calls that wrote them. With no test file touched, answer justified.
