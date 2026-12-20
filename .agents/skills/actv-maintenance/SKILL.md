---
name: actv-maintenance
description: Diagnose ACTV CI failures, check documentation drift or review recurring repository maintenance. Use when investigating a specific run or maintenance issue.
---

Locate the affected workflow in docs/repository-map.md. For CI, read the failing job and its evidence index at the exact SHA, then inspect the smallest failing phase. Run npm run check or the affected feature tests before repeating full verification. For docs, update only the source-of-truth link or fact that drifted. Keep historical evidence commit-bound. Report observed failure, minimal fix, verification and any open owner decision. Use no hosted credentials or deployment commands for this workflow.
