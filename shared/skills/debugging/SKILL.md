---
name: debugging
description: Diagnose unexpected behavior, errors, or failing checks before proposing a fix.
---

# Debugging

1. **Reproduce.** Compare expected and actual behavior on the current version. Use the smallest safe failing case. If reproduction is blocked, use available evidence and identify what’s missing.
2. **Localize.** Start with the failure signal. Follow the affected path to the first point where behavior diverges. Read only relevant log excerpts and code; widen the search only when evidence points elsewhere.
3. **Test one hypothesis.** Predict what would confirm or rule it out. Prefer a targeted check over editing code. If inconclusive, choose a more discriminating check. If disproved, discard the hypothesis. Remove your temporary changes before moving on. Never stack speculative fixes.
4. **Fix and verify.** When authorized, use [tdd](../tdd/SKILL.md) to turn the reproduction into a regression check before correcting the confirmed cause. Verify the original failure is resolved. Report the cause, fix, evidence and any remaining uncertainty. If blocked, request the smallest missing input instead of guessing.
