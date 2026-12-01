# Idea: more states on the face

> [!NOTE]
> Written before CODEX moved onto its own store (2026-11-26), so the code and section names it mentions are the pre-merge assistant's, now in `legacy/`. An idea to review, not a plan.

**Not built:** more states mapped to moods. Candidates (state in `src/renderer/runState.ts`): a clarification or approval waiting (`clarifications` not empty; curious), background research working (`backgroundStatus` not `Idle`; focused), daemon unreachable (`connection: 'unavailable'`; worried, today `asleep`), the user cancelling (`cancelling`; startled), resuming from suspend or connecting at launch (waking), a final answer arriving (`phase: 'final'`; excited). Needs a priority order when several hold at once (e.g. worried, asleep, startled, curious, thinking, focused, calm), with happy/sad/excited as brief moments rather than states. The removed CSS mascot also had an antenna pulse while thinking, floating z's while asleep and a slow head bob (git history); RoboBuddy draws none of these.

**Since built:** a mood set from what a conversation says ([Mood](../../architecture/mood.md): `set_mood`, dates the user
lists, background work), which the second half of this proposal asked for. Still not built: drives, levels that start a
job when they cross a threshold.
