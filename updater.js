// Auto-refresh: detecta nuevas versiones publicadas en GitHub Pages y recarga la página.
// Evita recargar mientras la persona está escribiendo o tiene un modal abierto.
(function () {
    'use strict';

    const CHECK_INTERVAL_MS = 45 * 1000;
    const VERSION_URL = 'version.json';
    const FILTER_FIELD_IDS = new Set([
        'search-input',
        'date-filter',
        'debt-search-input',
        'bcv-manual-input',
        'bcv-manual-eur-input'
    ]);

    const siteVersion = String(window.SITE_VERSION || '');
    let pendingVersion = null;
    let notice = null;

    function hasVisibleModal() {
        return Array.from(document.querySelectorAll('.modal-overlay')).some(function (el) {
            return getComputedStyle(el).display !== 'none';
        });
    }

    function isBusy() {
        const active = document.activeElement;
        if (active && active.matches('input, textarea, select')) return true;
        if (hasVisibleModal()) return true;

        const fields = document.querySelectorAll('input[type="text"], input[type="number"], textarea');
        return Array.from(fields).some(function (el) {
            if (FILTER_FIELD_IDS.has(el.id)) return false;
            return String(el.value || '').trim() !== '';
        });
    }

    function removeNotice() {
        if (notice && notice.parentNode) notice.parentNode.removeChild(notice);
        notice = null;
    }

    function showNotice() {
        if (notice) return;

        notice = document.createElement('div');
        notice.setAttribute('role', 'status');
        notice.style.cssText = [
            'position:fixed',
            'right:16px',
            'bottom:16px',
            'z-index:2000',
            'display:flex',
            'align-items:center',
            'gap:12px',
            'max-width:min(360px, calc(100vw - 32px))',
            'padding:10px 14px',
            'border-radius:10px',
            'background:rgba(15,15,19,0.96)',
            'border:1px solid rgba(255,255,255,0.14)',
            'color:#f5f5f7',
            'font:500 0.82rem/1.4 Outfit, sans-serif',
            'box-shadow:0 10px 30px rgba(0,0,0,0.5)'
        ].join(';');

        const text = document.createElement('span');
        text.textContent = 'Nueva versión disponible. Se aplicará al terminar de editar.';

        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = 'Actualizar';
        button.style.cssText = [
            'border:none',
            'border-radius:6px',
            'padding:5px 10px',
            'background:#f03244',
            'color:#fff',
            'cursor:pointer',
            'font:600 0.78rem Outfit, sans-serif',
            'white-space:nowrap'
        ].join(';');
        button.addEventListener('click', applyUpdate);

        notice.appendChild(text);
        notice.appendChild(button);
        document.body.appendChild(notice);
    }

    function applyUpdate() {
        if (!pendingVersion) return;
        removeNotice();
        const url = new URL(window.location.href);
        url.searchParams.set('v', pendingVersion);
        window.location.replace(url.toString());
    }

    function maybeApply() {
        if (pendingVersion && !isBusy()) applyUpdate();
    }

    async function checkVersion() {
        try {
            const response = await fetch(VERSION_URL + '?cb=' + Date.now(), { cache: 'no-store' });
            if (!response.ok) return;

            const data = await response.json();
            const remoteVersion = String(data.version || '');
            if (!remoteVersion) return;

            if (remoteVersion === siteVersion) {
                pendingVersion = null;
                removeNotice();
                return;
            }

            pendingVersion = remoteVersion;
            if (isBusy()) showNotice();
            else applyUpdate();
        } catch (error) {
            // Sin conexión: se reintentará en el próximo ciclo.
        }
    }

    checkVersion();
    setInterval(checkVersion, CHECK_INTERVAL_MS);

    document.addEventListener('visibilitychange', function () {
        if (document.visibilityState === 'visible') {
            checkVersion();
            maybeApply();
        }
    });
    document.addEventListener('input', maybeApply);
    document.addEventListener('change', maybeApply);

    if ('serviceWorker' in navigator && window.location.protocol === 'https:') {
        window.addEventListener('load', function () {
            navigator.serviceWorker.register('sw.js').catch(function () {});
        });
    }
})();
