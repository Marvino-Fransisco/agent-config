---
name: spec
description: Plan a technical change and its verification from a request or approved business outcomes. Hand off to implementation only when requested and approved.
disable-model-invocation: true
---

# Spec

Use the approved brainstorm brief when handed off, otherwise the user's request. Do not require brainstorming. Ask for missing input or unresolved product decisions, not reconfirmation of settled requirements. Skip small or obvious changes unless a spec is explicitly requested.

## Design verification before the solution

Use [domain-modeling](../domain-modeling/SKILL.md) to check the affected process, rules and invariants. Walk each business outcome and acceptance scenario from trigger to observable result, including side effects and what must remain unchanged.

Look for missing cases where relevant: boundaries, invalid transitions, permissions, retries, concurrency, partial failure and recovery. Surface conflicts or undefined outcomes rather than inventing policy.

Inspect existing checks. For each material scenario, choose the simplest reliable way to prove the behavior, not implementation details. Identify coverage to reuse, tests to add or change, and any repeatable manual checks. Flag gaps and limitations. Plan checks here; do not write tests yet.

## Design the change

Trace the affected paths, owners, consumers and relevant architectural decisions. Prefer the simplest approach that satisfies the scenarios and fits existing patterns. Explain only material trade-offs, dependencies and risks. Recommend a resolution for open technical choices. Flag unverified assumptions. Delegate significant ADR proposals to domain-modeling.

Use [SPEC-TEMPLATE.md](./SPEC-TEMPLATE.md). Reference the brief or request rather than repeating it.

## Deliver

Reuse the spec for this change or follow the owning project's spec conventions. Report the path. If placement is unclear or saving is unavailable, provide the Markdown inline and say it was not saved. For a spec-only request, stop without changing code or task state.

## When the user also requests a build

1. Present the spec and proposed task steps, each with an outcome and a verification check. Ask for one explicit approval covering both. An approved brainstorm brief or an upfront request for the full flow is not that approval.
2. Before changing task state or starting code, check for work already in progress using the current conversation and any available task list. If there is conflicting work, leave it intact and ask the user whether to finish or set it aside. Wait until the conflict is resolved.
3. After approval and with no conflict, track the approved steps in the existing task list or a checklist in the conversation. Reference the approved spec and record progress and evidence in the checklist, not the spec. Begin implementation using [tdd](../tdd/SKILL.md) without another confirmation if you can make the changes; otherwise explain what remains for the user to do.
4. If the technical plan, agreed behavior, or acceptance criteria change materially, pause affected work, revise the spec and breakdown, and ask for approval again. Reconfirm a brainstorm brief if the change invalidates it. Routine implementation choices do not require reapproval.
