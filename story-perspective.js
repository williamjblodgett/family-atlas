export function storyConnectionSentence(name, label) {
  if (label === 'You') return 'This story includes you.';
  const possible = label.startsWith('Possible: ');
  const relation = (possible ? label.slice('Possible: '.length) : label).toLowerCase();
  const verb = possible ? 'may be' : 'is';
  if (relation.startsWith('your ')) return `${name} ${verb} ${relation}.`;
  if (relation.startsWith('spouse of your ')) return `${name} ${verb} the ${relation}.`;
  return '';
}

export function personalizeStory(text, describePerson) {
  return String(text || '').replace(/([ \t]*)\{\{family:\s*([A-Z0-9-]+)\}\}/g, (_, space, id) => {
    const sentence = describePerson(id);
    return sentence ? `${space}${sentence}` : '';
  }).trim();
}
