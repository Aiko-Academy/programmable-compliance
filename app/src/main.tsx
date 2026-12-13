import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import './styles.css';

// Le meme bundle sert en direct (port 4320, chemins a la racine) et derriere nginx (sous le prefixe de la plateforme).
const SEGMENT = window.location.pathname.split('/').filter(Boolean)[0];
const basename = SEGMENT && !['transfer', 'repo', 'stablecoin', 'policy-manager', 'records', 'toolkit'].includes(SEGMENT) ? `/${SEGMENT}` : '';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter basename={basename}>
      <App />
    </BrowserRouter>
  </React.StrictMode>,
);
