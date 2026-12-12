---
name: tdd
description: Use test-driven development when implementing features, changing business behavior, fixing bugs or refactoring, with or without a spec.
---

# Test-driven development

Start only when implementation is authorized. Use the agreed scenarios or derive them from the request. Identify the expected results, side effects and what must not change. Resolve unclear expectations before coding.

Work one behavior at a time using the project's existing tools and conventions.

1. **Red.** Before changing production behavior, run the smallest reliable test that demonstrates the gap. Reuse a failing regression case or add or adapt a test. Confirm it fails for the expected reason, not a setup error. If it passes, check whether the behavior already exists or the test misses the case.
2. **Green.** Make the simplest change that satisfies the behavior. Rerun the test. Never weaken assertions, skip checks or change expected behavior to get a pass.
3. **Refactor.** Improve the design if needed while keeping checks green. Rerun affected checks before moving on.

For unchanged behavior, establish a passing baseline instead of manufacturing a failure. Reuse adequate coverage. When automation is impractical, use a repeatable check with an explicit expected result and explain its limits.

Before finishing, run relevant regression checks and compare the evidence against all agreed scenarios. Report failures and unverified outcomes explicitly.
