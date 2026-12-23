import useDocusaurusContext from '@docusaurus/useDocusaurusContext';

// The supported agents as one phrase, as docusaurus.config.ts reads them from the registry.
export default function AgentNames(): string {
  return useDocusaurusContext().siteConfig.customFields?.agentNames as string;
}
