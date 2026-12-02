import React from 'react';
import { createRoot } from 'react-dom/client';
import { view } from '@forge/bridge';
import App from './App.jsx';
import './styles.css';

// Follow Jira's light/dark theme: exposes --ds-* design tokens to our CSS.
view.theme.enable().catch(() => {});

view.getContext().then((context) => {
  createRoot(document.getElementById('root')).render(<App context={context} />);
});
