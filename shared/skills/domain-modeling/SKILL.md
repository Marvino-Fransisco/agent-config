---
name: domain-modeling
description: Discover, challenge and maintain domain terminology, business rules and business processes. Use for domain discussions, glossaries, context maps and architecture decision records (ADRs).
---

# Domain Modeling

## Find the owner

Identify which domain owns the concept or decision. Check project guidance, documentation indexes, context maps, links and nearby examples for its authoritative documents. Follow local naming, structure and formats, including combined documents. Read only relevant sections. Neither the Git root nor the working directory establishes ownership.

Use shared documentation for genuinely shared knowledge. Keep distinct meanings in their own contexts. If ownership or placement remains unclear, propose a location and ask before writing there; continue modeling in the meantime.

## Challenge the model

Revisit the relevant sources as new terms, rules and processes emerge. Use canonical language. Test ambiguous meanings, lifecycle transitions and exceptions with concrete examples: does cancellation end the whole order or just one line?

Distinguish documented policy, observed behavior and proposed changes. Check current behavior against available evidence such as code or tests. Surface contradictions and their consequences for resolution in the ongoing discussion; never treat implementation alone as policy.

## Maintain approved knowledge

Track proposed changes during discussion. Record durable knowledge once approved under the current workflow. An approved brief covers the knowledge it settles; do not request separate wording or file approvals for clear destinations. Keep unresolved proposals out of authoritative documents.

Update the owning section or create the missing document when there is approved content. Use these defaults only where no format exists:

- **Glossary:** canonical meaning, aliases and boundaries. See [GLOSSARY-FORMAT.md](./GLOSSARY-FORMAT.md).
- **Business rules:** when a rule applies, what it requires or forbids, and exceptions.
- **Business processes:** trigger, actors, key steps and decisions, exceptions and observable outcomes. Link to governing rules rather than repeating them.

Replace superseded rules in place and reconcile affected definitions, processes and links. If history must remain, mark obsolete guidance as superseded and link to its replacement. Keep future policy distinct from current policy until it takes effect.

Use a [glossary map](./GLOSSARY-MAP-FORMAT.md) only for confirmed distinct contexts, not merely separate folders. Do not move or delete an existing glossary without approval.

## Offer ADRs sparingly

Offer an [ADR](./ADR-FORMAT.md) only for a hard-to-reverse architectural trade-off that would be surprising without context. Obtain explicit approval before writing it.
