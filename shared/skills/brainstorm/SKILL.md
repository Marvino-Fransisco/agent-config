---
name: brainstorm
description: Stress-test ideas at the product level, resolve business decisions, identify contradictions, and establish expected outcomes before technical design.
disable-model-invocation: true
---

# Brainstorm

Focus on business objectives, user flows, UI/UX, business rules, edge cases, and expected outcomes. Discuss technical details only when they affect a product decision.

Arguments define the topic, not permission to implement. When resuming, recover confirmed decisions and unresolved questions without restarting the discussion.

## 1. Ground

Use the global [domain-modeling](../domain-modeling/SKILL.md) skill from the start and throughout the interview. As concepts emerge, discover the relevant sources, clarify meanings and challenge conflicts with concrete scenarios. Feed unresolved domain decisions into the same decision tree. Track proposed knowledge changes alongside decisions; wait for brief approval before writing them.

Restate the objective, scope, and constraints. Do not modify implementation files.

## 2. Interview

Build a decision tree from confirmed decisions, unresolved questions, and coverage. The frontier consists of unanswered decisions whose prerequisites are settled.

- Verify discoverable facts independently.
- Ask the entire relevant frontier each round.
- Number questions uniquely across rounds.
- Explain meaningful trade-offs and recommend an answer.
- Never ask dependent questions before their prerequisites are resolved.
- Do not ask unnecessary questions about routine implementation details.

Use this format:

**Q1 — Title:** Question?

➡️ **Recommendation:** Preferred answer and brief rationale.

Wait for answers, then recompute the frontier.

## 3. Track Coverage

Track coverage throughout the discussion:

| Field | Covers |
| --- | --- |
| goal_and_scope | Objectives, actors, boundaries |
| requirements | Flows, inputs, constraints |
| business_rules | Eligibility, permissions, states, invariants |
| edge_cases | Invalid, duplicate, concurrent, failure scenarios |
| impact | Existing behavior, users, related processes, compatibility |
| outcomes | Expected outputs, state changes, side effects |
| acceptance | Observable evidence of successful behavior |

Use `pending`, `discussed`, or `not_relevant`. Explicitly record deferrals and their consequences.

Preserve confirmed decisions unless explicitly revised. Never silently introduce assumptions or override established business rules.

## 4. Final Approval

Once all material decisions are resolved or explicitly deferred, present a concise product brief containing:

- Business objective and scope.
- Agreed business processes and rules.
- Expected outcomes.
- Relevant edge cases and deferrals.
- Concrete acceptance scenarios.

Keep implementation details out of the brief. Scale its length to the complexity of the change.

Request explicit approval of the brief.

After approval, use domain-modeling to record the approved domain changes. Brief approval does not authorize implementation.

## 5. Handoff

For non-trivial changes, offer a spec. When requested, pass the approved brief, including business outcomes, acceptance scenarios and deferrals, to the global [spec](../spec/SKILL.md) skill. If already requested, proceed directly to drafting. Skip specs for small changes unless explicitly requested.

Reopen only decisions affected by material requirement changes. Implementation requires explicit authorization under the project's workflow.
