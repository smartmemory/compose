/**
 * PairPage — /m/pair?code=XXX (COMP-MOBILE-REMOTE S05).
 *
 * Two states:
 *   1. With ?code= → device-name form (prefilled from UA) → POST
 *      /api/auth/pair/complete → store tokens → paired mode → /m/agents.
 *   2. Without ?code= → codeless re-pair screen: instructions plus a
 *      paste-the-pairing-URL input (camera-less fallback). wsFetch redirects
 *      here on unrecoverable gate 401s. No API calls until a code is present.
 *
 * Uses raw fetch (NOT wsFetch) for the pair/complete exchange — this is the
 * bootstrap path, before any auth state exists.
 */

import React, { useCallback, useState } from 'react';
import {
  ACCESS_KEY, REFRESH_KEY, EXPIRY_KEY,
  setSensitiveToken,
} from '../../lib/compose-api.js';
import { safeNextPath, setAuthMode } from '../../lib/wsFetch.js';
import { setRemoteMode } from '../../lib/wsUrl.js';

function parsePlatformFromUA(ua) {
  if (!ua) return 'Unknown';
  if (/iPad|iPhone|iPod/.test(ua)) return 'iOS';
  if (/Android/.test(ua)) return 'Android';
  if (/Mac/.test(ua)) return 'macOS';
  if (/Win/.test(ua)) return 'Windows';
  if (/Linux/.test(ua)) return 'Linux';
  return 'Unknown';
}

function parseBrowserFromUA(ua) {
  if (!ua) return 'Browser';
  if (/Edg/.test(ua)) return 'Edge';
  if (/CriOS|Chrome/.test(ua)) return 'Chrome';
  if (/FxiOS|Firefox/.test(ua)) return 'Firefox';
  if (/Safari/.test(ua)) return 'Safari';
  return 'Browser';
}

function extractCodeFromUrl(input) {
  const idx = String(input).indexOf('?');
  if (idx === -1) return null;
  try {
    const params = new URLSearchParams(String(input).slice(idx + 1));
    return params.get('code') || null;
  } catch {
    return null;
  }
}

export default function PairPage() {
  const [code, setCode] = useState(() => {
    try {
      const params = new URLSearchParams(window.location.search || '');
      return params.get('code') || null;
    } catch {
      return null;
    }
  });
  const [deviceName, setDeviceName] = useState(() => {
    const ua = (typeof navigator !== 'undefined' && navigator.userAgent) || '';
    return `${parsePlatformFromUA(ua)} (${parseBrowserFromUA(ua)})`;
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [pastedUrl, setPastedUrl] = useState('');
  const [ended] = useState(() => new URLSearchParams(window.location.search || '').get('ended') === '1');

  const [replaces] = useState(() => { try { return !!localStorage.getItem(REFRESH_KEY); } catch { return false; } });
  const replacing = replaces && (
    <p data-testid="mobile-pair-replaces" className="m-pair-instructions">
      This device keeps its access to one project at a time. Pairing it now replaces the access it has.
    </p>
  );

  const handlePastedUrl = useCallback((e) => {
    const val = e.target.value;
    setPastedUrl(val);
    const raw = val.trim().toUpperCase();
    const extracted = /^[A-Z2-9]{9}$/.test(raw) ? raw : extractCodeFromUrl(val);
    if (extracted) {
      setCode(extracted);
      setError(null);
    }
  }, []);

  const handleSubmit = useCallback(async (e) => {
    e?.preventDefault();
    if (!code) return;
    setLoading(true);
    setError(null);
    try {
      // Raw fetch — bootstrap path, deliberately not wsFetch.
      const res = await fetch('/api/auth/pair/complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, device_name: deviceName }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const problem = data?.code ?? data?.error;
        const message = problem === 'CodeExpired' ? 'Code expired.'
          : problem === 'CodeInvalid' ? 'This code is invalid or no longer active.'
            : `Pairing failed. ${data?.error || `HTTP ${res.status}`}`;
        if (problem === 'CodeExpired' || problem === 'CodeInvalid' || res.status === 410) {
          setPastedUrl('');
          setCode(null);
        }
        setError(`${message} Use a fresh local code or a link from compose remote pair.`);
        return;
      }
      localStorage.setItem(ACCESS_KEY, data.access_token);
      localStorage.setItem(REFRESH_KEY, data.refresh_token);
      localStorage.setItem(EXPIRY_KEY, String(Date.now() + data.expires_in * 1000));
      setSensitiveToken(data.access_token);
      setAuthMode('mobile-paired');
      // COMP-OVERVIEW-4: a desktop tab that sent the owner here to sign in goes back to where it was (same origin only).
      let next = null;
      try { next = safeNextPath(new URLSearchParams(window.location.search || '').get('next')); } catch { next = null; }
      if (!next) setRemoteMode(true);
      window.location.href = next ?? '/m/agents';
    } catch (err) {
      setError(`Pairing failed: ${err.message}. On your desktop, run \`compose remote pair\` to generate a new code.`);
    } finally {
      setLoading(false);
    }
  }, [code, deviceName]);

  if (!code) {
    // Codeless re-pair screen — also the landing page for unrecoverable gate 401s.
    return (
      <div className="m-root" data-testid="mobile-pair-codeless-screen">
        <header className="m-header">
          <div className="m-header-title">Pair this device</div>
        </header>
        <main className="m-main m-pair-page">
          {ended && (
            <p role="alert" data-testid="mobile-pair-ended" className="m-pair-error">
              The access of this device has ended. To use Compose here again, pair it with a new code from the computer.
            </p>
          )}
          {replacing}
          <p data-testid="mobile-pair-codeless-instructions" className="m-pair-instructions">
            For a local pairing code, start Compose with <code>compose start --pair-browser</code>.
            Enter the one-time code below within five minutes. Only pair a browser you trust. Pairing also allows build operations.
            For remote access, paste the link from <code>compose remote pair</code>.
          </p>
          <div className="m-pair-field">
            <label htmlFor="m-pair-url-input" className="m-pair-label">Pairing code or URL</label>
            <input
              id="m-pair-url-input"
              data-testid="mobile-pair-url-input"
              className="m-pair-input"
              type="text"
              placeholder="9-character code or pairing URL"
              value={pastedUrl}
              onChange={handlePastedUrl}
              autoComplete="off"
            />
          </div>
          {error && (
            <p role="alert" data-testid="mobile-pair-error" className="m-pair-error">{error}</p>
          )}
        </main>
      </div>
    );
  }

  return (
    <div className="m-root" data-testid="mobile-pair-code-screen">
      <header className="m-header">
        <div className="m-header-title">Complete pairing</div>
      </header>
      <main className="m-main m-pair-page">
        <p className="m-pair-instructions">
          Give this device a name so you can recognize it in the paired devices
          list.
        </p>
        {replacing}
        <form onSubmit={handleSubmit} className="m-pair-form">
          <div className="m-pair-field">
            <label htmlFor="m-pair-device-name" className="m-pair-label">Device name</label>
            <input
              id="m-pair-device-name"
              data-testid="mobile-pair-device-name-input"
              className="m-pair-input"
              type="text"
              value={deviceName}
              onChange={(e) => setDeviceName(e.target.value)}
              disabled={loading}
              required
            />
          </div>
          {error && (
            <p role="alert" data-testid="mobile-pair-error" className="m-pair-error">{error}</p>
          )}
          <button
            type="submit"
            data-testid="mobile-pair-submit-btn"
            className="m-pair-btn"
            disabled={loading || !deviceName.trim()}
          >
            {loading ? 'Pairing…' : 'Pair this device'}
          </button>
        </form>
      </main>
    </div>
  );
}
