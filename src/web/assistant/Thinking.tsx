// What a reasoning model is thinking, or thought, folded under a Thinking row.

import { use_follow_tail } from "@x-tech-laboratories/x-app/web/react/following";
import { FormGroup } from "@x-tech-laboratories/x-app/web/react/layout";

// What a reasoning model is thinking, or thought, folded under a Thinking row that opens to about ten lines, following
// the newest text as it streams unless the reader has scrolled up.
export function Thinking({ text, active = true }: { text: string; active?: boolean }) {
  const tail = use_follow_tail<HTMLParagraphElement>(text, active);
  return (
    <FormGroup class_name="reply-thinking" summary={<span className="muted small">{active ? "Thinking…" : "Thinking"}</span>}>
      <p ref={tail.ref} className="muted small reply-thinking-text" onScroll={tail.on_scroll}>
        {text}
      </p>
    </FormGroup>
  );
}
