// The public vocabulary is independent of immutable archive identities.
export const preset = 'ia-agent';
export const presetVersion = 3;
export const catalogue = Object.freeze([
  ['method', 'Work procedures', true],
  ['kb', 'Knowledge and evidence', true],
  ['authoring', 'IA records and plugins', true],
  ['approval', 'Record ratification'],
  ['repo', 'Repository structure'],
  ['git', 'Shared Git rules and setup', false, 'repo-law'],
  ['product', 'Requirements and traceability', false, 'product-base'],
  ['design', 'Design components and patterns', false, 'design-base'],
  ['slack', 'Offline Slack channel governance', false, 'slack-base'],
].map(([term, description, core = false, published = term]) => Object.freeze({
  name: `ia-${term}`, description, core, id: `inventarch/ia-${published}-kit`,
})));

export function byName(name) {
  return catalogue.find(row => row.name === name);
}

export function byId(id) {
  return catalogue.find(row => row.id === id);
}
