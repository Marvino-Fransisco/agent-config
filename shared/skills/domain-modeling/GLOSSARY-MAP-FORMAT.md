# Glossary map format

Keep the map with shared domain documentation. Describe each context’s responsibility and link to its glossary relative to the map. Link existing rules, processes or ADRs where useful; do not duplicate their content.

```markdown
# Glossary map

| Context | Responsibility | Glossary | Context ADRs |
| --- | --- | --- | --- |
| Ordering | Accepts and tracks purchase commitments. | [Ordering glossary](ordering/GLOSSARY.md) | [Ordering ADRs](ordering/docs/adr/) |
| Billing | Issues invoices and tracks payment. | [Billing glossary](billing/GLOSSARY.md) | — |
```

If an interaction between contexts needs clarification, add a short `## Context relationships` section. Describe what one context gives to or expects from the other in domain language. Do not create placeholder files or directories just to fill the table.
