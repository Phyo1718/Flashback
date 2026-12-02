import React from 'react';
import Panel from './views/Panel.jsx';
import Admin from './views/Admin.jsx';
import Radar from './views/Radar.jsx';
import Byline from './views/Byline.jsx';

// One bundle, several Forge modules: pick the view from the module type.
export default function App({ context }) {
  const type = context?.extension?.type;
  if (type === 'jira:adminPage') return <Admin context={context} />;
  if (type === 'jira:projectPage') return <Radar context={context} />;
  if (type === 'confluence:contentBylineItem') return <Byline context={context} />;
  return <Panel context={context} />;
}
