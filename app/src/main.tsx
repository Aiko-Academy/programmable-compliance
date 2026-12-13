import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import './styles.css';

// Le meme bundle sert en direct (port 4320, chemins a la racine) et derriere nginx (/pc-ui/…).
const basename = window.location.pathname.startsWith('/pc-ui') ? '/pc-ui' : '';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter basename={basename}>
      <App />
    </BrowserRouter>
  </React.StrictMode>,
);
