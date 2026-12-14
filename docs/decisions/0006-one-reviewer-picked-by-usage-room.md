# 0006: One reviewer by default, picked across agents by usage room

## Context

Every change but a behavior-free one gets a review before its pull request ([Risk classes and flows](../workflow.md)). Each reviewer reads the whole diff and costs a session's tokens and an agent's usage.

Workers run on several agents. The build role already picks its agent by usage room: a candidate leaves the first agent only for a lead of at least 10 points ([Worker cap](../watcher-start-order.md#worker-cap)). A reviewer from another vendor than the builder's may catch what the builder's model misses.

## Decision

- The `review` role defaults to one reviewer on the grade `frontier`.
- Its candidates come from every enabled agent. The pick follows the build role's rule: a candidate leaves the first agent only for a lead of at least 10 points of usage room. On equal room it prefers a vendor other than the builder's.
- A candidate list pins a specific reviewer. A list with several entries is opt-in multi-review: each entry reviews.
- The review stays mandatory, except for a behavior-free change such as docs text, comments, copy or a rename.

## Consequences

- A change costs one review session by default. More reviews cost only where you configure them.
- A full agent does not hold up reviews while another agent has room.
- The reviewer often runs on another agent than the builder, so each enabled agent needs a working sign-in for review as well as for build.
- The pick needs the builder's vendor to apply the tie rule.

## Rejected options

- **Several reviewers by default.** Each extra reviewer costs a full session on every change. You opt in where the risk earns it.
- **Always a reviewer from another vendor.** A full agent would then hold up the review. Room decides first; the vendor breaks a tie.
- **The builder's agent alone.** It spends the builder's room and repeats the builder's blind spots.
- **No review for routine changes.** The review is the one check of a change's logic before CI. Only behavior-free changes skip it.
