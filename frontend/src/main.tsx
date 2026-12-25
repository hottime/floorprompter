import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';

// 기존 PWA 서비스 워커 캐시로 인해 수정 코드가 반영되지 않는 현상 방지
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.getRegistrations().then((registrations) => {
    for (const registration of registrations) {
      registration.update();
    }
  });
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
