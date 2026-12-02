import React from 'react';
import Panel from './views/Panel.jsx';
import Admin from './views/Admin.jsx';

// One bundle, several Forge modules: pick the view from the module type.
export default function App({ context }) {
  const type = context?.extension?.type;
  if (type === 'jira:adminPage') return <Admin context={context} />;
  return <Panel context={context} />;
}
