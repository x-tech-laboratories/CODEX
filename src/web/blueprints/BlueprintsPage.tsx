// The Blueprints page: what waits for the user, then every blueprint as a row of the nodes table.

// ── Imports ──────────────────────────────────────────────────────────────────

import { AddIcon, Icon } from "@x-tech-laboratories/x-app/web/react/icons";
import { Section } from "@x-tech-laboratories/x-app/web/react/layout";
import { ScrollText } from "lucide-react";

import { blueprint_type } from "../../shared/blueprints/model.ts";
import { use_data } from "../api.ts";
import { NodesTablePage } from "../contexts/NodesTablePage.tsx";
import { new_blueprint } from "./BlueprintView.tsx";
import { BlueprintProposalCard } from "./ProposalCard.tsx";

// ── Page ─────────────────────────────────────────────────────────────────────

// The Blueprints page: the proposals waiting for the user, then every blueprint in the nodes table, those applying
// everywhere with Global as their path.
export function BlueprintsPage() {
  const proposals = use_data((api) => api.list_blueprint_proposals());
  const waiting = proposals.data ?? [];
  return (
    <NodesTablePage
      initial_type={blueprint_type}
      lock_type
      title="Blueprints"
      empty_title="No blueprints yet"
      icon={<Icon icon={ScrollText} />}
      subtitle="Workflows you taught the assistant: when each applies, its rules and its steps in order."
      actions={
        <button type="button" className="accent solid" onClick={() => new_blueprint(null)}>
          <Icon icon={AddIcon} /> New blueprint
        </button>
      }
      panel={
        waiting.length > 0 && (
          <Section title={`Waiting for you · ${waiting.length}`}>
            {waiting.map((proposal) => (
              <BlueprintProposalCard key={proposal.id} proposal={proposal} />
            ))}
          </Section>
        )
      }
    />
  );
}
