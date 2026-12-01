---
title: "Idea: a behaviour tree as the top-level selector"
---

```text
[ROOT]
  │
  ▼
(?) Main Assistant Selector  <── Tries branches left-to-right until one succeeds
  │
  ├──► (->) 1. Emergency & Policy Guardrail Sequence
  │      ├── [Condition: Request violates safety/policy OR critical ambiguity?]
  │      └── (Action: Refuse safely OR Ask single clarifying question)
  │
  ├──► (->) 2. Active Task / Pending Approval Resume Sequence
  │      ├── [Condition: Pending user confirmation OR paused multi-step plan exists?]
  │      ├── (?) Approval & State Gate
  │      │     ├── (->) [Condition: User approved] ──► (Action: Commit buffered side-effect)
  │      │     ├── (->) [Condition: User rejected/modified] ──► (Action: Update/cancel plan state)
  │      │     └── (Action: Re-prompt for confirmation)
  │      └── (Action: Resume remaining plan steps)
  │
  ├──► (->) 3. Fast-Path Single-Turn Sequence
  │      ├── [Condition: Low complexity AND no external side effects (Q&A, draft, lookup)?]
  │      ├── (?) Optional Read-Only Grounding
  │      │     ├── (->) [Condition: Needs live/private context] ──► (Action: Read Calendar/Docs/Mail)
  │      │     └── (Action: Proceed with parametric knowledge)
  │      └── (Action: LLM Generate & Respond)
  │
  └──► (->) 4. Long-Horizon Goal Execution Sequence
         ├── (Action: LLM Decompose Goal into Task Graph + Exit Criteria)
         └── (*) Loop Until Goal Complete or Budget Exceeded
               ├── [Condition: Step budget & token budget within limits?]
               ├── (Action: Select next ready sub-task)
               ├── (?) Side-Effect & Risk Gate
               │     ├── [Condition: Read-only / reversible action?]
               │     └── (->) [Condition: External write (send email, book, pay, delete)]
               │           └── (Action: Stage action & pause tree for Human Approval Gate)
               ├── (Action: LLM + Tool Execute bounded sub-task)
               └── (?) Verification & Re-Plan Gate
                     ├── [Condition: Sub-task exit criteria verified?]
                     └── (Action: LLM Re-plan / repair task graph from failure signal)
```
