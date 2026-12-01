# Idea: autonomy that learns from approvals

Each change a call can make has a level the user sets by hand today ([Tools and the action policy](../../architecture/tools-and-the-action-policy.md)).
The idea, from the pre-merge "autonomy ladder": let the levels move with what the user does.

- Approving the same kind of change again and again offers to move it up a level; a rejection moves it down or keeps
  it where it is.
- The offer is itself a proposal in the Inbox. Only the user raises a level, as now.
- What was learned is kept as `guidance` the user can read and delete.

**Open before it could be built:** what "the same kind of change" is (the call, the call and the node, the call and the
source); how many approvals make an offer; and that outside content must never count towards one.
