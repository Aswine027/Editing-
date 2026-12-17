import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

const api = async (path, options = {}) => {
    const token = localStorage.getItem('frameflow_token');
    const headers = { ...(options.headers || {}) };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (!(options.body instanceof FormData)) headers['Content-Type'] = 'application/json';

    const method = (options.method || 'GET').toUpperCase();
    const isLocalHost = typeof window !== 'undefined' && ['localhost', '127.0.0.1'].includes(window.location.hostname);

    const fetchOnce = async () => {
        try {
            return await fetch(path, { ...options, headers });
        } catch {
            if (isLocalHost) {
                try {
                    return await fetch(`http://127.0.0.1:5000${path}`, { ...options, headers });
                } catch {
                    throw new Error('Backend server is unavailable. Start it with npm run dev --prefix server.');
                }
            }
            throw new Error('Network connection interrupted. Please try again.');
        }
    };

    let response;
    let data = {};
    const maxAttempts = method === 'GET' ? 3 : 1;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        response = await fetchOnce();
        const rawText = await response.text().catch(() => '');
        try { data = rawText ? JSON.parse(rawText) : {}; } catch { data = {}; }

        const transient = !response.ok && response.status >= 500 && (!data.message || response.status === 503);
        if (!transient || attempt === maxAttempts - 1) break;
        await new Promise((resolve) => window.setTimeout(resolve, 600 * (attempt + 1)));
    }

    if (response.status === 401 && token && !path.startsWith('/api/auth/')) {
        window.dispatchEvent(new CustomEvent('frameflow:unauthorized'));
    }

    if (!response.ok) throw new Error(data.message || `Request failed (${response.status})`);
    return data;
};

const apiBlob = async (path, options = {}) => {
    const token = localStorage.getItem('frameflow_token');
    const headers = { ...(options.headers || {}) };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (options.body && !(options.body instanceof FormData)) headers['Content-Type'] = 'application/json';
    const isLocalHost = typeof window !== 'undefined' && ['localhost', '127.0.0.1'].includes(window.location.hostname);
    let response;
    try {
        response = await fetch(path, { ...options, headers });
    } catch {
        if (isLocalHost) {
            response = await fetch(`http://127.0.0.1:5000${path}`, { ...options, headers });
        } else {
            throw new Error('Network connection interrupted.');
        }
    }
    if (!response.ok) {
        const text = await response.text().catch(() => '');
        let msg = `Request failed (${response.status})`;
        try { msg = JSON.parse(text)?.message || msg; } catch {}
        throw new Error(msg);
    }
    return response.blob();
};

const money = (value) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(value || 0);
const statusClass = (status) => status?.toLowerCase().replaceAll(' ', '-');
const statusLabel = (status) => status === 'Revision Requested' ? 'Rework' : status;
const ROLE_OPTIONS = [
    { value: 'client', label: 'Client Dashboard', shortLabel: 'Client', icon: '◈', desc: 'Post projects & approve deliveries' },
    { value: 'editor', label: 'Editor Dashboard', shortLabel: 'Editor', icon: '▶', desc: 'Claim & deliver edits' },
    { value: 'project_manager', label: 'Project Manager', shortLabel: 'Project Manager', icon: '▣', desc: 'Coordinate projects & reviews' },
    { value: 'admin', label: 'Admin Dashboard', shortLabel: 'Admin', icon: '♙', desc: 'Projects, payouts & team access' }
];
const RoleIcon = ({ role }) => {
    if (role === 'client') {
        return <svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><rect x="3" y="4" width="14" height="12" rx="2.5" stroke="currentColor" strokeWidth="1.6" /><path d="M7 10.2l2 2 4-4.2" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>;
    }
    if (role === 'editor') {
        return <svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><rect x="2.8" y="4.2" width="14.4" height="11.6" rx="2.5" stroke="currentColor" strokeWidth="1.6" /><path d="M8.5 7.5l4.4 2.5-4.4 2.5V7.5z" fill="currentColor" /></svg>;
    }
    if (role === 'project_manager') {
        return <svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><rect x="3" y="3.5" width="6" height="6" rx="1.4" stroke="currentColor" strokeWidth="1.6" /><rect x="11" y="3.5" width="6" height="6" rx="1.4" stroke="currentColor" strokeWidth="1.6" /><rect x="3" y="11" width="14" height="5.5" rx="1.5" stroke="currentColor" strokeWidth="1.6" /></svg>;
    }
    return <svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M10 3l5.5 2.4v4.4c0 3.6-2.3 6.5-5.5 7.7-3.2-1.2-5.5-4.1-5.5-7.7V5.4L10 3z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" /><path d="M7.8 10.2l1.6 1.6 3-3.2" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>;
};
function RoleSelectorGrid({ value, onChange, disabled = false, className = '', ariaLabel = 'Account type' }) {
    return (
        <div className={`role-selector is-four ${className}`.trim()} aria-label={ariaLabel}>
            {ROLE_OPTIONS.map((item) => {
                const active = value === item.value;
                return (
                    <button key={item.value} type="button" className={active ? 'active' : ''} aria-pressed={active} disabled={disabled} onClick={() => onChange(item.value)}>
                        <span className="role-pill-icon"><RoleIcon role={item.value} /></span>
                        <span className="role-pill-copy">
                            <strong>{item.label}</strong>
                        </span>
                        {active && <i className="role-pill-check" aria-hidden="true">✓</i>}
                    </button>
                );
            })}
        </div>
    );
}
const getRoleOption = (role) => ROLE_OPTIONS.find((item) => item.value === role) || ROLE_OPTIONS[3];
const roleLabel = (role, roleType) => (role === 'editor' && roleType ? roleType : getRoleOption(role).label);
const defaultPageForRole = (role) => (role === 'editor' ? 'marketplace' : 'dashboard');
const ALLOWED_PAGES_BY_ROLE = {
    admin: ['dashboard', 'projects', 'review', 'users', 'payments', 'settings'],
    project_manager: ['dashboard', 'clients', 'projects', 'review', 'editors', 'invoices', 'payments', 'settings'],
    editor: ['marketplace', 'projects', 'chat', 'settings'],
    client: ['dashboard', 'upload', 'projects', 'review', 'chat', 'payments', 'settings']
};
const renderPreparedCanvasUrl = (img, crop, targetWidth, invertIfDark) => {
    const sx = Math.round(img.naturalWidth * (crop?.x ?? 0));
    const sy = Math.round(img.naturalHeight * (crop?.y ?? 0));
    const sw = Math.max(1, Math.round(img.naturalWidth * (crop?.w ?? 1)));
    const sh = Math.max(1, Math.round(img.naturalHeight * (crop?.h ?? 1)));
    const scale = targetWidth ? targetWidth / sw : 1;
    const dw = Math.max(1, Math.round(sw * scale));
    const dh = Math.max(1, Math.round(sh * scale));
    const canvas = document.createElement('canvas');
    canvas.width = dw;
    canvas.height = dh;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, dw, dh);
    if (invertIfDark) {
        const imageData = ctx.getImageData(0, 0, dw, dh);
        const d = imageData.data;
        let sum = 0;
        let count = 0;
        for (let i = 0; i < d.length; i += 16) {
            sum += (d[i] + d[i + 1] + d[i + 2]) / 3;
            count += 1;
        }
        if (count > 0 && sum / count < 125) {
            for (let i = 0; i < d.length; i += 4) {
                d[i] = 255 - d[i];
                d[i + 1] = 255 - d[i + 1];
                d[i + 2] = 255 - d[i + 2];
            }
            ctx.putImageData(imageData, 0, 0);
        }
    }
    return canvas.toDataURL('image/png');
};
const extractAmountsFromText = (text, allowBareNumbers = false) => {
    const found = [];
    const addAmount = (raw) => {
        const num = Number(String(raw || '').replace(/,/g, ''));
        if (Number.isFinite(num) && num > 0 && num <= 10000000) {
            found.push(Math.round(num * 100) / 100);
        }
    };
    const currencyRegex = /(?:₹|rs\.?|inr)\s*([0-9]{1,3}(?:,[0-9]{2,3})*(?:\.[0-9]{1,2})?|[0-9]+(?:\.[0-9]{1,2})?)/gi;
    let m;
    while ((m = currencyRegex.exec(text)) !== null) addAmount(m[1]);
    if (allowBareNumbers) {
        for (const line of text.split(/\r?\n/)) {
            const cleaned = line.trim();
            if (!cleaned || /am|pm|dec|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|\+91|@|bank|id/i.test(cleaned)) continue;
            const bareRegex = /(?:^|\s)([1-9][0-9]{0,2}(?:,[0-9]{2,3})+|[1-9][0-9]{0,5})(?:\.([0-9]{1,2}))?(?=\s|$)/g;
            let bm;
            while ((bm = bareRegex.exec(cleaned)) !== null) {
                const whole = bm[1].replace(/,/g, '');
                if (whole.length === 4 && Number(whole) >= 2020 && Number(whole) <= 2035) continue;
                addAmount(bm[2] ? `${whole}.${bm[2]}` : whole);
            }
        }
    }
    return [...new Set(found)];
};
const verifyUpiPaymentScreenshot = async (file) => {
    const objectUrl = URL.createObjectURL(file);
    try {
        const img = await new Promise((resolve, reject) => {
            const el = new Image();
            el.onload = () => resolve(el);
            el.onerror = () => reject(new Error('Could not read image'));
            el.src = objectUrl;
        });
        if (img.naturalWidth < 180 || img.naturalHeight < 180) {
            return { valid: false, reason: 'Invalid payment screenshot — image is too small or unclear.' };
        }
        const { createWorker } = await import('tesseract.js');
        const worker = await createWorker('eng');
        let text = '';
        let heroAmounts = [];
        try {
            const result = await worker.recognize(objectUrl);
            text = result?.data?.text || '';

            const heroTightUrl = renderPreparedCanvasUrl(img, { x: 0.2, y: 0.2, w: 0.6, h: 0.12 }, 240, true);
            await worker.setParameters({ tessedit_pageseg_mode: '11' });
            const heroTightRes = await worker.recognize(heroTightUrl);
            heroAmounts.push(...extractAmountsFromText(heroTightRes?.data?.text || '', true));

            if (heroAmounts.length === 0) {
                const heroWideUrl = renderPreparedCanvasUrl(img, { x: 0.12, y: 0.12, w: 0.76, h: 0.28 }, 300, true);
                const heroWideRes = await worker.recognize(heroWideUrl);
                heroAmounts.push(...extractAmountsFromText(heroWideRes?.data?.text || '', true));
            }
        } finally {
            await worker.terminate();
        }
        const lower = text.toLowerCase();
        const markers = [
            'upi transaction id', 'upi ref', 'utr', 'google pay', 'google transaction id',
            'phonepe', 'paytm', 'bhim', '@ok', '@ybl', '@ibl', '@axl', '@paytm', '@upi',
            'completed', 'paid', 'debited', 'credited', 'bank', 'from:', 'to:'
        ];
        const markerCount = markers.filter((m) => lower.includes(m)).length;
        const hasExplicitUpiLabel = /upi\s*transaction\s*id|utr(?:\s*no)?|upi\s*ref|google\s*transaction\s*id|@(ok|ybl|ibl|axl|paytm|upi)/i.test(text);
        const labeledMatch = text.match(/(?:upi\s*transaction\s*id|utr(?:\s*no\.?)?|upi\s*ref(?:\s*no\.?)?)[:\s\r\n]*(\d{12})/i);
        const all12DigitIds = [...new Set((text.match(/\b\d{12}\b/g) || []))];
        const primaryId = labeledMatch?.[1] || all12DigitIds[0] || '';
        if ((!hasExplicitUpiLabel && markerCount < 2) || !primaryId) {
            return {
                valid: false,
                reason: 'Invalid payment screenshot — upload a UPI payment screenshot (like Google Pay / PhonePe / Paytm) with a visible 12-digit UPI transaction ID.'
            };
        }
        const fullTextCurrencyAmounts = extractAmountsFromText(text, false);
        const detectedAmounts = [...new Set([...heroAmounts, ...fullTextCurrencyAmounts])];
        if (detectedAmounts.length === 0) {
            return {
                valid: false,
                reason: 'Invalid payment screenshot — could not detect the ₹ amount clearly in this receipt.'
            };
        }
        return {
            valid: true,
            upiTransactionId: primaryId,
            detectedIds: all12DigitIds.length ? all12DigitIds : [primaryId],
            detectedAmount: detectedAmounts[0],
            detectedAmounts
        };
    } catch {
        return {
            valid: false,
            reason: 'Invalid or unreadable payment screenshot. Please upload a clear UPI receipt image.'
        };
    } finally {
        URL.revokeObjectURL(objectUrl);
    }
};
const normalizeSubmissionLink = (raw) => {
    const trimmed = String(raw || '').trim();
    if (!trimmed) return '';
    if (/^(drive\.google\.com|docs\.google\.com|youtube\.com|www\.youtube\.com|m\.youtube\.com|youtu\.be)\//i.test(trimmed)) {
        return `https://${trimmed}`;
    }
    return trimmed;
};
const isValidSubmissionLink = (raw) => {
    try {
        const url = new URL(normalizeSubmissionLink(raw));
        if (!['http:', 'https:'].includes(url.protocol)) return false;
        const host = url.hostname.toLowerCase();
        const pathName = url.pathname || '';
        const hasPathOrQuery = (pathName && pathName !== '/') || url.search.length > 1;
        if (host === 'drive.google.com' || host === 'docs.google.com') {
            return /^\/(file\/d\/|drive\/(u\/\d+\/)?folders\/|open|uc)/i.test(pathName + url.search) || hasPathOrQuery;
        }
        if (['youtube.com', 'www.youtube.com', 'm.youtube.com'].includes(host)) {
            return (pathName === '/watch' && url.searchParams.has('v')) || /^\/(shorts|embed|live)\/[^/]+/i.test(pathName);
        }
        if (host === 'youtu.be') {
            return pathName.length > 1;
        }
        return false;
    } catch {
        return false;
    }
};
const pad2 = (n) => String(Math.max(0, Math.floor(n))).padStart(2, '0');
const toLocalDateTimeInput = (value) => {
    if (!value) return '';
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return '';
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
};
const formatDeadline = (value) => {
    if (!value) return 'Not set';
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return 'Not set';
    return d.toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
};
const formatCountdown = (deadline, nowMs) => {
    const target = new Date(deadline).getTime();
    if (Number.isNaN(target)) return { diffMs: 0, label: '00:00:00', urgent: false, expired: true };
    const diffMs = Math.max(0, target - nowMs);
    const totalSeconds = Math.floor(diffMs / 1000);
    const days = Math.floor(totalSeconds / 86400);
    const hours = Math.floor((totalSeconds % 86400) / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    const hms = `${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}`;
    return {
        diffMs,
        label: days > 0 ? `${days}d ${hms}` : hms,
        urgent: diffMs > 0 && diffMs <= 2 * 3600 * 1000,
        expired: diffMs <= 0
    };
};
const getTimeGreeting = () => {
    const hour = new Date().getHours();
    if (hour >= 5 && hour < 12) return 'Good Morning';
    if (hour >= 12 && hour < 17) return 'Good Afternoon';
    return 'Good Evening';
};

function getInviteTokenFromHash() {
    const hash = window.location.hash || '';
    const qIdx = hash.indexOf('?');
    const pathPart = (qIdx >= 0 ? hash.slice(0, qIdx) : hash).replace(/^#\/?/, '');
    if (pathPart !== 'invite' || qIdx < 0) return '';
    return new URLSearchParams(hash.slice(qIdx + 1)).get('token') || '';
}

function BrandLogo({ compact = false }) {
    return (
        <span className={`befhue-logo-badge ${compact ? 'is-compact' : ''}`}>
            <img src="/befhue-logo.png" alt="befhue." />
        </span>
    );
}

function InviteAccept({ token, currentUser, onLogoutForInvite, onComplete, onBackToLogin }) {
    const [invite, setInvite] = useState(null);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState('');
    const [form, setForm] = useState({ name: '', phone: '' });
    const [error, setError] = useState('');
    const [submitting, setSubmitting] = useState(false);

    useEffect(() => {
        let active = true;
        setLoading(true);
        setLoadError('');
        api(`/api/auth/invite?token=${encodeURIComponent(token)}`)
            .then((data) => {
                if (!active) return;
                setInvite(data);
                if (data.name) setForm((prev) => prev.name ? prev : { ...prev, name: data.name });
            })
            .catch((err) => { if (active) setLoadError(err.message); })
            .finally(() => { if (active) setLoading(false); });
        return () => { active = false; };
    }, [token]);

    const submit = async (event) => {
        event.preventDefault();
        setError('');
        setSubmitting(true);
        try {
            const data = await api('/api/auth/invite/accept', {
                method: 'POST',
                body: JSON.stringify({ token, name: form.name, phone: form.phone })
            });
            localStorage.setItem('frameflow_token', data.token);
            localStorage.setItem('frameflow_user', JSON.stringify(data.user));
            onComplete(data.user);
        } catch (err) {
            setError(err.message);
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <div className="login-shell is-glass-auth">
            <VideoEditingBackdrop />
            <section className="login-visual"><BrandLogo /><div><p className="eyebrow">PRIVATE CREATOR NETWORK</p><h1>Great edits deserve<br />a great workflow.</h1><p>Claim, create, review and get paid — all in one focused workspace.</p></div></section>
            <section className="login-panel">
                <div className="login-card login-card-elevated">
                    <div className="mobile-brand"><BrandLogo compact /></div>
                    <p className="eyebrow">WORKSPACE INVITATION</p>
                    {loading ? (
                        <>
                            <h2>Checking invite…</h2>
                            <p className="field-hint">Please wait while we verify your invite link.</p>
                        </>
                    ) : loadError ? (
                        <>
                            <h2>Invite unavailable</h2>
                            <div className="alert">{loadError}</div>
                            <button type="button" className="primary full" onClick={onBackToLogin}>Go to Sign in <span>→</span></button>
                        </>
                    ) : currentUser ? (
                        <>
                            <h2>Already signed in</h2>
                            <p className="field-hint">You are signed in as <strong>{currentUser.email}</strong>. Sign out first to accept this invite for <strong>{invite.email}</strong>.</p>
                            <div className="invite-summary-pill">
                                <span>Role: <strong>{roleLabel(invite.role, invite.roleType)}</strong></span>
                                <small>{invite.email}</small>
                            </div>
                            <button type="button" className="primary full" onClick={onLogoutForInvite}>Sign out &amp; Accept invite <span>→</span></button>
                            <button type="button" className="login-text-button" onClick={onBackToLogin}>Return to workspace</button>
                        </>
                    ) : (
                        <form onSubmit={submit} className="invite-accept-form">
                            <h2>Create your {roleLabel(invite.role, invite.roleType)} account</h2>
                            <div className="invite-summary-pill">
                                <span>Invited email</span>
                                <strong>{invite.email}</strong>
                            </div>
                            {error && <div className="alert">{error}</div>}
                            <label>Full name<input required autoFocus placeholder="Enter your full name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
                            <label>WhatsApp / Phone number<input required type="tel" placeholder="919876543210" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></label>
                            <button className="primary full" type="submit" disabled={submitting}>{submitting ? 'Creating account…' : 'Create account & Sign in'} <span>→</span></button>
                            <p className="login-hint">After setup, sign in anytime using Email OTP. <button type="button" className="login-text-button" onClick={onBackToLogin}>Back to sign in</button></p>
                        </form>
                    )}
                </div>
            </section>
        </div>
    );
}

function getInitialLoginPrefill() {
    const hash = window.location.hash || '';
    const qIdx = hash.indexOf('?');
    const params = qIdx >= 0 ? new URLSearchParams(hash.slice(qIdx + 1)) : new URLSearchParams(window.location.search || '');
    return {
        email: (params.get('email') || '').trim()
    };
}

function Login({ onLogin }) {
    const [flow, setFlow] = useState('login');
    const [form, setForm] = useState(() => ({ email: getInitialLoginPrefill().email, otp: '' }));
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [busy, setBusy] = useState(false);

    const submit = async (event) => {
        event.preventDefault();
        setError('');
        setNotice('');
        setBusy(true);
        try {
            if (flow === 'loginVerify') {
                const data = await api('/api/auth/login/otp/verify', { method: 'POST', body: JSON.stringify({ email: form.email, otp: form.otp }) });
                localStorage.setItem('frameflow_token', data.token);
                localStorage.setItem('frameflow_user', JSON.stringify(data.user));
                onLogin(data.user);
                return;
            }
            const data = await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ email: form.email }) });
            if (data.otpRequired) {
                setForm((prev) => ({ ...prev, otp: '' }));
                setFlow('loginVerify');
                setNotice(data.message);
                return;
            }
            localStorage.setItem('frameflow_token', data.token);
            localStorage.setItem('frameflow_user', JSON.stringify(data.user));
            onLogin(data.user);
        } catch (err) { setError(err.message); }
        finally { setBusy(false); }
    };

    const resendLoginCode = async () => {
        setError('');
        setNotice('');
        try {
            const data = await api('/api/auth/login/otp/resend', { method: 'POST', body: JSON.stringify({ email: form.email }) });
            setNotice(data.message);
        } catch (err) { setError(err.message); }
    };

    const eyebrow = flow === 'loginVerify' ? 'LOGIN VERIFICATION' : 'WELCOME BACK';
    const heading = flow === 'loginVerify' ? 'Enter login OTP' : 'Sign in with Email OTP';
    const submitLabel = flow === 'loginVerify' ? 'Verify & Sign in' : 'Send login OTP';

    return <div className="login-shell is-glass-auth">
        <VideoEditingBackdrop />
        <section className="login-visual">
            <BrandLogo />
            <div>
                <p className="eyebrow">PRIVATE CREATOR NETWORK</p>
                <h1>Great edits deserve<br />a great workflow.</h1>
                <p>Claim, create, review and get paid — all in one focused workspace.</p>
            </div>
        </section>
        <section className="login-panel">
            <form className="login-card login-card-elevated" onSubmit={submit}>
                <div className="mobile-brand"><BrandLogo compact /></div>
                <div className="login-card-header">
                    <span className="login-eyebrow-pill">{eyebrow}</span>
                    <h2>{heading}</h2>
                    {flow === 'login' && <p className="login-subcopy">Enter your registered email to sign in to your assigned workspace.</p>}
                </div>
                {error && <div className="alert">{error}</div>}
                {notice && <div className="login-notice" role="status">{notice}</div>}
                {flow === 'login' && (
                    <label>Email address<input type="email" autoComplete="email" autoFocus placeholder="you@company.com" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required /><span className="field-hint">No password needed — we will send a 6-digit verification code.</span></label>
                )}
                {flow === 'loginVerify' && <label>6-digit verification code<input inputMode="numeric" autoComplete="one-time-code" autoFocus placeholder="••••••" pattern="[0-9]{6}" maxLength={6} value={form.otp} onChange={(e) => setForm({ ...form, otp: e.target.value.replace(/\D/g, '').slice(0, 6) })} required /></label>}
                <button className="primary full login-submit-btn" type="submit" disabled={busy}>{busy ? 'Please wait…' : submitLabel} <span>→</span></button>
                {flow === 'loginVerify' && <button className="login-text-button" type="button" onClick={resendLoginCode}>Resend login OTP</button>}
                {flow === 'login' && <p className="login-hint">Passwordless Email OTP · Your workspace role is assigned by your Admin</p>}
                {flow === 'loginVerify' && <p className="login-hint">OTP sent to {form.email}. <button className="login-text-button" type="button" onClick={() => { setFlow('login'); setError(''); setNotice(''); }}>Back to sign in</button></p>}
            </form>
        </section>
    </div>;
}

function DeadlineDateTimePicker({ value, onChange, required = false, placeholder = 'Select deadline date & time' }) {
    const parseValue = (val) => {
        if (val && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(String(val))) {
            const [datePart, timePart] = String(val).split('T');
            const [y, m, d] = datePart.split('-').map(Number);
            const [hh, mm] = timePart.split(':').map(Number);
            const period = hh >= 12 ? 'PM' : 'AM';
            const hour12 = hh % 12 === 0 ? 12 : hh % 12;
            return { year: y, month: m - 1, day: d, hour12, minute: mm, period };
        }
        const now = new Date(Date.now() + 3 * 3600 * 1000);
        const hh = now.getHours();
        return {
            year: now.getFullYear(),
            month: now.getMonth(),
            day: now.getDate(),
            hour12: hh % 12 === 0 ? 12 : hh % 12,
            minute: Math.floor(now.getMinutes() / 5) * 5,
            period: hh >= 12 ? 'PM' : 'AM'
        };
    };

    const [open, setOpen] = useState(false);
    const initial = parseValue(value);
    const [viewYear, setViewYear] = useState(initial.year);
    const [viewMonth, setViewMonth] = useState(initial.month);
    const [selDay, setSelDay] = useState(initial.day);
    const [selYear, setSelYear] = useState(initial.year);
    const [selMonth, setSelMonth] = useState(initial.month);
    const [hour12, setHour12] = useState(initial.hour12);
    const [minute, setMinute] = useState(initial.minute);
    const [period, setPeriod] = useState(initial.period);

    const openPicker = () => {
        const parsed = parseValue(value);
        setViewYear(parsed.year);
        setViewMonth(parsed.month);
        setSelYear(parsed.year);
        setSelMonth(parsed.month);
        setSelDay(parsed.day);
        setHour12(parsed.hour12);
        setMinute(parsed.minute);
        setPeriod(parsed.period);
        setOpen(true);
    };

    const commitValue = (y, m, d, h12, min, per) => {
        let h24 = h12 % 12;
        if (per === 'PM') h24 += 12;
        const pad = (n) => String(n).padStart(2, '0');
        onChange(`${y}-${pad(m + 1)}-${pad(d)}T${pad(h24)}:${pad(min)}`);
    };

    const applyPreset = (daysOffset, targetHour24, targetMin = 0) => {
        const dt = new Date();
        if (daysOffset === 0 && targetHour24 === null) {
            dt.setHours(dt.getHours() + 3, 0, 0, 0);
        } else {
            dt.setDate(dt.getDate() + daysOffset);
            dt.setHours(targetHour24, targetMin, 0, 0);
        }
        const y = dt.getFullYear();
        const m = dt.getMonth();
        const d = dt.getDate();
        const hh = dt.getHours();
        const mm = dt.getMinutes();
        const per = hh >= 12 ? 'PM' : 'AM';
        const h12 = hh % 12 === 0 ? 12 : hh % 12;
        setViewYear(y);
        setViewMonth(m);
        setSelYear(y);
        setSelMonth(m);
        setSelDay(d);
        setHour12(h12);
        setMinute(mm);
        setPeriod(per);
        commitValue(y, m, d, h12, mm, per);
    };

    const formattedPreview = (() => {
        if (!value) return '';
        const dt = new Date(value);
        if (Number.isNaN(dt.getTime())) return value;
        return dt.toLocaleString('en-IN', {
            day: 'numeric',
            month: 'short',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            hour12: true
        });
    })();

    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const firstWeekday = new Date(viewYear, viewMonth, 1).getDay();
    const prevMonthDays = new Date(viewYear, viewMonth, 0).getDate();
    const calendarCells = [];
    for (let i = firstWeekday - 1; i >= 0; i -= 1) {
        calendarCells.push({ day: prevMonthDays - i, inMonth: false });
    }
    for (let d = 1; d <= daysInMonth; d += 1) {
        calendarCells.push({ day: d, inMonth: true });
    }
    while (calendarCells.length % 7 !== 0) {
        calendarCells.push({ day: calendarCells.length - (firstWeekday + daysInMonth) + 1, inMonth: false });
    }

    const today = new Date();
    const monthTitle = new Date(viewYear, viewMonth, 1).toLocaleString('en-US', { month: 'long', year: 'numeric' });
    const goMonth = (delta) => {
        const dt = new Date(viewYear, viewMonth + delta, 1);
        setViewYear(dt.getFullYear());
        setViewMonth(dt.getMonth());
    };

    const draftFormatted = `${String(selDay).padStart(2, '0')} ${new Date(selYear, selMonth, 1).toLocaleString('en-US', { month: 'short' })} ${selYear}, ${String(hour12).padStart(2, '0')}:${String(minute).padStart(2, '0')} ${period}`;

    return (
        <div className="deadline-picker-wrap">
            {required && (
                <input
                    type="text"
                    required
                    value={value || ''}
                    onChange={() => {}}
                    tabIndex={-1}
                    aria-hidden="true"
                    className="deadline-native-anchor"
                />
            )}
            <button type="button" className={`deadline-trigger-btn ${value ? 'has-value' : ''}`} onClick={openPicker}>
                <span className="deadline-trigger-icon" aria-hidden="true">📅</span>
                <span className="deadline-trigger-text">{formattedPreview || placeholder}</span>
                <span className="deadline-trigger-caret" aria-hidden="true">▾</span>
            </button>
            {open && createPortal(
                <div className="payout-overlay deadline-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) setOpen(false); }}>
                    <section className="payout-dialog deadline-dialog" role="dialog" aria-modal="true" aria-label="Select deadline date and time">
                        <div className="payout-dialog-heading">
                            <div>
                                <p className="eyebrow">DEADLINE SCHEDULER</p>
                                <h2>Pick date &amp; time</h2>
                            </div>
                            <button type="button" className="payout-close" aria-label="Close date picker" onClick={() => setOpen(false)}>×</button>
                        </div>

                        <div className="deadline-presets">
                            <button type="button" className="secondary compact" onClick={() => applyPreset(0, null)}>⚡ +3 Hours</button>
                            <button type="button" className="secondary compact" onClick={() => applyPreset(0, 18, 0)}>Today 6 PM</button>
                            <button type="button" className="secondary compact" onClick={() => applyPreset(1, 18, 0)}>Tomorrow 6 PM</button>
                            <button type="button" className="secondary compact" onClick={() => applyPreset(2, 18, 0)}>+2 Days</button>
                        </div>

                        <div className="deadline-body">
                            <div className="deadline-calendar">
                                <div className="deadline-cal-head">
                                    <strong>{monthTitle}</strong>
                                    <div className="deadline-cal-nav">
                                        <button type="button" aria-label="Previous month" onClick={() => goMonth(-1)}>‹</button>
                                        <button type="button" aria-label="Next month" onClick={() => goMonth(1)}>›</button>
                                    </div>
                                </div>
                                <div className="deadline-weekdays">
                                    {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map((w) => <span key={w}>{w}</span>)}
                                </div>
                                <div className="deadline-days-grid">
                                    {calendarCells.map((cell, idx) => {
                                        const isSelected = cell.inMonth && cell.day === selDay && viewMonth === selMonth && viewYear === selYear;
                                        const isToday = cell.inMonth && cell.day === today.getDate() && viewMonth === today.getMonth() && viewYear === today.getFullYear();
                                        return (
                                            <button
                                                key={idx}
                                                type="button"
                                                disabled={!cell.inMonth}
                                                className={`deadline-day-btn ${cell.inMonth ? '' : 'is-muted'} ${isSelected ? 'active' : ''} ${isToday ? 'is-today' : ''}`}
                                                onClick={() => {
                                                    setSelYear(viewYear);
                                                    setSelMonth(viewMonth);
                                                    setSelDay(cell.day);
                                                    commitValue(viewYear, viewMonth, cell.day, hour12, minute, period);
                                                }}
                                            >
                                                {cell.day}
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>

                            <div className="deadline-time-panel">
                                <div className="deadline-ampm-row" role="group" aria-label="AM or PM">
                                    {['AM', 'PM'].map((p) => (
                                        <button
                                            key={p}
                                            type="button"
                                            className={period === p ? 'active' : ''}
                                            onClick={() => {
                                                setPeriod(p);
                                                commitValue(selYear, selMonth, selDay, hour12, minute, p);
                                            }}
                                        >{p}</button>
                                    ))}
                                </div>

                                <span className="deadline-time-label">Hour</span>
                                <div className="deadline-hours-grid">
                                    {[12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((h) => (
                                        <button
                                            key={h}
                                            type="button"
                                            className={hour12 === h ? 'active' : ''}
                                            onClick={() => {
                                                setHour12(h);
                                                commitValue(selYear, selMonth, selDay, h, minute, period);
                                            }}
                                        >{String(h).padStart(2, '0')}</button>
                                    ))}
                                </div>

                                <span className="deadline-time-label">Minute</span>
                                <div className="deadline-minutes-row">
                                    {[0, 15, 30, 45].map((m) => (
                                        <button
                                            key={m}
                                            type="button"
                                            className={minute === m ? 'active' : ''}
                                            onClick={() => {
                                                setMinute(m);
                                                commitValue(selYear, selMonth, selDay, hour12, m, period);
                                            }}
                                        >:{String(m).padStart(2, '0')}</button>
                                    ))}
                                    <input
                                        type="number"
                                        min="0"
                                        max="59"
                                        aria-label="Custom minute"
                                        className="deadline-min-input"
                                        value={String(minute).padStart(2, '0')}
                                        onChange={(e) => {
                                            const val = Math.max(0, Math.min(59, Number(e.target.value || 0)));
                                            setMinute(val);
                                            commitValue(selYear, selMonth, selDay, hour12, val, period);
                                        }}
                                    />
                                </div>
                            </div>
                        </div>

                        <div className="deadline-footer">
                            <span className="deadline-live-preview">◷ {draftFormatted}</span>
                            <div className="deadline-footer-actions">
                                {!required && value && (
                                    <button type="button" className="secondary compact" onClick={() => { onChange(''); setOpen(false); }}>Clear</button>
                                )}
                                <button
                                    type="button"
                                    className="primary compact"
                                    onClick={() => {
                                        commitValue(selYear, selMonth, selDay, hour12, minute, period);
                                        setOpen(false);
                                    }}
                                >Done ✓</button>
                            </div>
                        </div>
                    </section>
                </div>,
                document.body
            )}
        </div>
    );
}

function VideoEditingBackdrop() {
    return (
        <div className="ve-backdrop" aria-hidden="true">
            <div className="ve-orb ve-orb-crimson" />
            <div className="ve-orb ve-orb-amber" />
            <div className="ve-orb ve-orb-studio" />
            <div className="ve-silk ve-silk-one" />
            <div className="ve-silk ve-silk-two" />
            <span className="ve-bokeh ve-bokeh-1" />
            <span className="ve-bokeh ve-bokeh-2" />
            <span className="ve-bokeh ve-bokeh-3" />
            <span className="ve-bokeh ve-bokeh-4" />
            <div className="ve-vignette" />
        </div>
    );
}

function getDesktopNotificationPermission() {
    if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
    return Notification.permission;
}

async function showNativeDesktopNotification(notif, onNavigate) {
    if (typeof window === 'undefined' || !('Notification' in window) || Notification.permission !== 'granted') return;
    const title = notif?.title || 'befhue. Update';
    const route = String(notif?.route || 'dashboard').replace(/^#\/?/, '') || 'dashboard';
    const options = {
        body: notif?.body || '',
        icon: '/befhue-logo.png',
        badge: '/befhue-logo.png',
        tag: `befhue-${notif?._id || notif?.type || Date.now()}`,
        data: { route, projectId: notif?.projectId || '' },
        renotify: false
    };
    try {
        if ('serviceWorker' in navigator) {
            const reg = await Promise.race([
                navigator.serviceWorker.ready,
                new Promise((resolve) => setTimeout(() => resolve(null), 600))
            ]);
            if (reg?.showNotification) {
                await reg.showNotification(title, options);
                return;
            }
        }
        const nativeNotif = new Notification(title, options);
        nativeNotif.onclick = () => {
            try { window.focus(); } catch { /* ignore focus errors */ }
            if (onNavigate) onNavigate(route);
            nativeNotif.close();
        };
    } catch {
        /* ignore OS notification delivery errors */
    }
}

function notifTypeIcon(type) {
    if (type === 'project_uploaded') return '⬆';
    if (type === 'review_submitted') return '🎬';
    if (type === 'client_approved') return '✓';
    if (type === 'client_rework') return '↺';
    if (type === 'client_payment') return '₹';
    return '🔔';
}

function formatNotifTime(dateStr) {
    if (!dateStr) return '';
    const diffSec = Math.max(0, Math.floor((Date.now() - new Date(dateStr).getTime()) / 1000));
    if (diffSec < 60) return 'Just now';
    if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
    if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
    return new Date(dateStr).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

function Shell({ user, onLogout, page, onNavigate, onSwitchRole, switchingRole, notifications = [], unreadNotifCount = 0, toastAlerts = [], onDismissToast, notifPermission = 'default', onRequestDesktopPermission, onMarkNotificationsRead, children }) {
    const [notifOpen, setNotifOpen] = useState(false);
    const items = user.role === 'admin'
        ? [['dashboard', '◫', 'Dashboard', 'Home'], ['projects', '▣', 'Projects', 'Projects'], ['review', '✓', 'Review queue', 'Reviews'], ['users', '♙', 'Users', 'Users'], ['payments', '₹', 'Payments', 'Payments'], ['settings', '⚙', 'Admin details', 'Admins']]
        : user.role === 'project_manager'
            ? [['dashboard', '◫', 'Dashboard', 'Home'], ['clients', '◈', 'Clients', 'Clients'], ['projects', '▣', 'Projects', 'Projects'], ['review', '✓', 'Review queue', 'Review'], ['editors', '♙', 'Editors', 'Editors'], ['invoices', '🧾', 'Invoices', 'Invoices'], ['payments', '₹', 'Payments', 'Payments'], ['settings', '⚙', 'My details', 'Details']]
            : user.role === 'editor'
                ? [['marketplace', '◫', 'Marketplace', 'Market'], ['projects', '▣', 'My projects', 'Projects'], ['chat', '💬', 'Messages', 'Chat'], ['settings', '⚙', 'My details', 'Details']]
                : [['dashboard', '◫', 'Dashboard', 'Home'], ['upload', '⬆', 'Upload video', 'Upload'], ['projects', '▣', 'My projects', 'Projects'], ['review', '✓', 'Review queue', 'Reviews'], ['chat', '💬', 'Messages', 'Chat'], ['payments', '₹', 'Payments', 'Payments'], ['settings', '⚙', 'My details', 'Details']];
    const roleShort = getRoleOption(user.role).shortLabel;
    const allowedRoles = Array.isArray(user.allowedRoles) && user.allowedRoles.length > 1 ? user.allowedRoles : [];
    const toggleDrawer = () => {
        const next = !notifOpen;
        setNotifOpen(next);
        if (next && unreadNotifCount > 0 && onMarkNotificationsRead) onMarkNotificationsRead();
    };
    const openNotifTarget = (notif) => {
        setNotifOpen(false);
        if (unreadNotifCount > 0 && onMarkNotificationsRead) onMarkNotificationsRead();
        if (notif?.route) onNavigate(notif.route);
    };
    return <div className="app-shell is-admin-glass-shell">
        <VideoEditingBackdrop />
        <aside className="sidebar"><div className="brand"><BrandLogo compact /></div>
            {allowedRoles.length > 1 && onSwitchRole && (
                <div className="workspace-switcher" aria-label="Switch workspace">
                    <small>WORKSPACE LOGIN</small>
                    <div className="workspace-switcher-grid">
                        {allowedRoles.map((r) => (
                            <button
                                key={r}
                                type="button"
                                className={user.role === r ? 'active' : ''}
                                disabled={switchingRole || user.role === r}
                                onClick={() => onSwitchRole(r)}
                            >
                                {getRoleOption(r).shortLabel}
                            </button>
                        ))}
                    </div>
                </div>
            )}
            <nav>{items.map(([key, icon, label, shortLabel]) => (
                <button key={key} className={page === key ? 'active' : ''} onClick={() => onNavigate(key)}>
                    <span className="nav-icon">{icon}</span>
                    <em className="nav-label-full">{label}</em>
                    <em className="nav-label-short">{shortLabel}</em>
                </button>
            ))}</nav>
            <div className="sidebar-bottom">
                <button type="button" className={`notif-sidebar-btn ${notifOpen ? 'active' : ''}`} onClick={toggleDrawer}>
                    <span>🔔</span>
                    <em>Alerts</em>
                    {unreadNotifCount > 0 ? <strong className="notif-unread-badge">{unreadNotifCount > 9 ? '9+' : unreadNotifCount}</strong> : (notifPermission === 'default' && <small className="notif-enable-pill">Enable</small>)}
                </button>
                <div className="profile"><div className="avatar">{user.name?.charAt(0)}</div><div><strong>{user.name}</strong><small>{roleShort}</small></div><button onClick={onLogout}>↪</button></div>
            </div>
        </aside><main className="main">
            <div className="mobile-topbar">
                <div className="mobile-topbar-brand">
                    <BrandLogo compact />
                    <div>
                        <small>{user.name} · {roleShort}</small>
                    </div>
                </div>
                <div className="mobile-topbar-actions">
                    <button type="button" className="mobile-icon-btn mobile-notif-btn" aria-label="Notifications" onClick={toggleDrawer}>
                        🔔
                        {unreadNotifCount > 0 && <span className="mobile-notif-dot">{unreadNotifCount > 9 ? '9+' : unreadNotifCount}</span>}
                    </button>
                    <button type="button" className="mobile-icon-btn" aria-label="Sign out" onClick={onLogout}>↪</button>
                </div>
            </div>
            {notifPermission === 'default' && (
                <div className="notif-enable-banner">
                    <div>
                        <strong>Enable laptop desktop alerts</strong>
                        <small>Get instant OS notifications for new client uploads, editor reviews, approvals &amp; reworks.</small>
                    </div>
                    <button type="button" className="primary compact" onClick={onRequestDesktopPermission}>Allow desktop alerts</button>
                </div>
            )}
            {notifOpen && (
                <section className="notif-drawer" aria-label="Notifications">
                    <div className="notif-drawer-head">
                        <div>
                            <p className="eyebrow">DESKTOP &amp; WORKSPACE ALERTS</p>
                            <h3>Notifications ({notifications.length})</h3>
                        </div>
                        <div className="notif-drawer-actions">
                            {unreadNotifCount > 0 && <button type="button" className="secondary compact" onClick={onMarkNotificationsRead}>Mark read</button>}
                            <button type="button" className="payout-close" onClick={() => setNotifOpen(false)}>×</button>
                        </div>
                    </div>
                    <div className="notif-perm-strip">
                        {notifPermission === 'granted' && <span className="notif-perm-ok">✓ Laptop notifications active</span>}
                        {notifPermission === 'default' && <button type="button" className="primary compact" onClick={onRequestDesktopPermission}>🔔 Turn on laptop notifications</button>}
                        {notifPermission === 'denied' && <small className="notif-perm-blocked">Notifications are blocked in browser site settings — allow them to receive laptop popups.</small>}
                        {notifPermission === 'unsupported' && <small className="notif-perm-blocked">This browser does not support desktop notifications.</small>}
                    </div>
                    <div className="notif-drawer-list">
                        {notifications.length === 0 ? (
                            <p className="notif-empty">No notifications yet. Activity for uploads, reviews, approvals, and reworks will appear here.</p>
                        ) : notifications.map((n) => (
                            <button key={n._id} type="button" className={`notif-item ${!n.read ? 'is-unread' : ''}`} onClick={() => openNotifTarget(n)}>
                                <span className="notif-item-icon">{notifTypeIcon(n.type)}</span>
                                <div className="notif-item-copy">
                                    <strong>{n.title}</strong>
                                    <p>{n.body}</p>
                                    <small>{formatNotifTime(n.createdAt)}</small>
                                </div>
                            </button>
                        ))}
                    </div>
                </section>
            )}
            {toastAlerts.length > 0 && (
                <div className="notif-toast-stack" aria-live="polite">
                    {toastAlerts.map((t) => (
                        <div key={t._id} className="notif-toast">
                            <button type="button" className="notif-toast-body" onClick={() => { if (onDismissToast) onDismissToast(t._id); openNotifTarget(t); }}>
                                <span className="notif-item-icon">{notifTypeIcon(t.type)}</span>
                                <div>
                                    <strong>{t.title}</strong>
                                    <p>{t.body}</p>
                                </div>
                            </button>
                            <button type="button" className="notif-toast-close" aria-label="Dismiss notification" onClick={() => onDismissToast && onDismissToast(t._id)}>×</button>
                        </div>
                    ))}
                </div>
            )}
            {allowedRoles.length > 1 && onSwitchRole && (
                <div className="mobile-workspace-switcher" aria-label="Switch workspace">
                    {allowedRoles.map((r) => (
                        <button
                            key={r}
                            type="button"
                            className={user.role === r ? 'active' : ''}
                            disabled={switchingRole || user.role === r}
                            onClick={() => onSwitchRole(r)}
                        >
                            {getRoleOption(r).shortLabel}
                        </button>
                    ))}
                </div>
            )}
            {children}
        </main>
    </div>;
}

function Header({ title, subtitle, action }) {
    return <header className="topbar"><div><p className="eyebrow">BEFHUE. WORKSPACE</p><h1>{title}</h1>{subtitle && <p>{subtitle}</p>}</div>{action}</header>;
}

const formatMonthLabel = (ym) => {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(ym || ''))) return ym || '';
    const [y, m] = ym.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, 1)).toLocaleString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
};

function MonthlyDashboardPanel({ role }) {
    const [selectedMonth, setSelectedMonth] = useState('');
    const [report, setReport] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');

    useEffect(() => {
        if (!['admin', 'project_manager', 'client'].includes(role)) return undefined;
        let cancelled = false;
        const fetchReport = async (silent = false) => {
            if (!silent) setLoading(true);
            try {
                const query = selectedMonth ? `?month=${encodeURIComponent(selectedMonth)}` : '';
                const data = await api(`/api/dashboard/monthly${query}`);
                if (cancelled) return;
                setReport(data);
                if (!selectedMonth && data?.month) setSelectedMonth(data.month);
                setError('');
            } catch (e) {
                if (!cancelled && !silent) setError(e.message);
            } finally {
                if (!cancelled && !silent) setLoading(false);
            }
        };
        fetchReport(false);
        const timer = window.setInterval(() => fetchReport(true), 8000);
        return () => {
            cancelled = true;
            window.clearInterval(timer);
        };
    }, [role, selectedMonth]);

    if (!['admin', 'project_manager', 'client'].includes(role)) return null;

    const monthsList = [...new Set([
        ...(report?.availableMonths || []),
        ...(selectedMonth ? [selectedMonth] : [])
    ])].sort((a, b) => b.localeCompare(a));

    const summary = report?.summary || {};
    const statuses = report?.statuses || {};
    const monthProjects = report?.projects || [];

    const clientBreakdown = Object.values(monthProjects.reduce((acc, item) => {
        const key = (item.clientName || 'Client').trim();
        if (!acc[key]) acc[key] = { name: key, videosGiven: 0, amount: 0 };
        acc[key].videosGiven += 1;
        acc[key].amount += Number(item.amount || 0);
        return acc;
    }, {})).sort((a, b) => b.videosGiven - a.videosGiven || a.name.localeCompare(b.name));

    const editorBreakdown = Object.values(monthProjects.reduce((acc, item) => {
        const ed = (item.editorName || '').trim();
        if (!ed || ed === 'Not assigned') return acc;
        if (!acc[ed]) acc[ed] = { name: ed, videosDone: 0, assigned: 0, amount: 0 };
        acc[ed].assigned += 1;
        if (['Submitted', 'Admin Approved', 'Completed'].includes(item.status)) {
            acc[ed].videosDone += 1;
        }
        acc[ed].amount += Number(item.amount || 0);
        return acc;
    }, {})).sort((a, b) => b.videosDone - a.videosDone || b.assigned - a.assigned);

    return (
        <section className="monthly-report-panel">
            <div className="monthly-report-head">
                <div>
                    <p className="eyebrow">MONTH-WISE STATISTICS &amp; REVIEW</p>
                    <div className="monthly-title-row">
                        <h2>{report?.monthLabel || formatMonthLabel(selectedMonth) || 'Monthly report'}</h2>
                        {report && (
                            <span className={`monthly-badge ${report.isCurrentMonth ? 'is-live' : 'is-archived'}`}>
                                {report.isCurrentMonth ? '● Current month · Resets to 0 on 1st' : '✓ Stored monthly report'}
                            </span>
                        )}
                    </div>
                </div>
                <div className="monthly-picker-controls">
                    <label>
                        <span>Select month</span>
                        <select
                            className="manager-assign-select monthly-select"
                            value={selectedMonth}
                            onChange={(e) => setSelectedMonth(e.target.value)}
                        >
                            {monthsList.map((m) => (
                                <option key={m} value={m}>
                                    {formatMonthLabel(m)}{m === report?.currentMonth ? ' (Current)' : ''}
                                </option>
                            ))}
                        </select>
                    </label>
                    <label>
                        <span>Jump to month</span>
                        <input
                            type="month"
                            className="monthly-month-input"
                            max={report?.currentMonth || undefined}
                            value={selectedMonth}
                            onChange={(e) => { if (e.target.value) setSelectedMonth(e.target.value); }}
                        />
                    </label>
                </div>
            </div>

            {error && <div className="alert">{error}</div>}
            {loading && !report ? (
                <div className="empty">Loading month-wise report…</div>
            ) : (
                <>
                    {role !== 'admin' && (
                        <>
                            <div className="stats monthly-kpi-grid">
                                <div className="stat monthly-kpi">
                                    <small>Given by Client</small>
                                    <strong>{summary.givenByClient ?? 0}</strong>
                                    <span>videos this month</span>
                                </div>
                                <div className="stat monthly-kpi">
                                    <small>Done by Editor</small>
                                    <strong>{summary.doneByEditor ?? 0}</strong>
                                    <span>submitted / completed</span>
                                </div>
                                <div className="stat monthly-kpi">
                                    <small>Assigned by Manager</small>
                                    <strong>{summary.assignedByManager ?? 0}</strong>
                                    <span>managed projects</span>
                                </div>
                                <div className="stat monthly-kpi">
                                    <small>Month Value</small>
                                    <strong>{money(summary.totalAmount || 0)}</strong>
                                    <span>{summary.totalProjects || 0} total project(s)</span>
                                </div>
                            </div>

                            <div className="stats monthly-status-strip">
                                {Object.entries(statuses).map(([name, count]) => (
                                    <div className="stat" key={name}>
                                        <small>{statusLabel(name)}</small>
                                        <strong>{count}</strong>
                                        <span>videos</span>
                                    </div>
                                ))}
                            </div>
                        </>
                    )}

                    {role === 'admin' && (
                        <div className="admin-breakdown-grid">
                            <div className="table-card monthly-table-card">
                                <div className="monthly-table-head">
                                    <strong>Client-wise videos given ({clientBreakdown.length})</strong>
                                    <small>{report?.monthLabel}</small>
                                </div>
                                <table>
                                    <thead>
                                        <tr>
                                            <th>Client</th>
                                            <th>Videos Given</th>
                                            <th>Amount</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {clientBreakdown.length === 0 ? (
                                            <tr><td colSpan="3" className="table-empty-cell">No client videos recorded for {report?.monthLabel || 'this month'} yet.</td></tr>
                                        ) : clientBreakdown.map((row) => (
                                            <tr key={row.name}>
                                                <td><strong>{row.name}</strong></td>
                                                <td>{row.videosGiven}</td>
                                                <td>{money(row.amount)}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>

                            <div className="table-card monthly-table-card">
                                <div className="monthly-table-head">
                                    <strong>Editor-wise videos done ({editorBreakdown.length})</strong>
                                    <small>{report?.monthLabel}</small>
                                </div>
                                <table>
                                    <thead>
                                        <tr>
                                            <th>Editor</th>
                                            <th>Videos Done</th>
                                            <th>Assigned</th>
                                            <th>Amount</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {editorBreakdown.length === 0 ? (
                                            <tr><td colSpan="4" className="table-empty-cell">No editors assigned or finished videos for {report?.monthLabel || 'this month'} yet.</td></tr>
                                        ) : editorBreakdown.map((row) => (
                                            <tr key={row.name}>
                                                <td><strong>{row.name}</strong></td>
                                                <td>{row.videosDone}</td>
                                                <td>{row.assigned}</td>
                                                <td>{money(row.amount)}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        </div>
                    )}

                    <div className="table-card monthly-table-card">
                        <div className="monthly-table-head">
                            <strong>Month-wise video report ({monthProjects.length})</strong>
                            <small>{report?.monthLabel}</small>
                        </div>
                        <table>
                            <thead>
                                <tr>
                                    <th>Project</th>
                                    <th>Client (Given by)</th>
                                    <th>Manager</th>
                                    <th>Editor (Done by)</th>
                                    <th>Amount</th>
                                    <th>Status</th>
                                    <th>Date</th>
                                </tr>
                            </thead>
                            <tbody>
                                {monthProjects.length === 0 ? (
                                    <tr>
                                        <td colSpan="7" className="table-empty-cell">
                                            No videos recorded in {report?.monthLabel || 'this month'} yet. Current month stats reset cleanly to 0 on the 1st of every month.
                                        </td>
                                    </tr>
                                ) : monthProjects.map((item, idx) => (
                                    <tr key={item.projectId || idx}>
                                        <td><strong>{item.name}</strong></td>
                                        <td>{item.clientName}</td>
                                        <td>{item.managerName || 'Unassigned'}</td>
                                        <td>{item.editorName || 'Not assigned'}</td>
                                        <td>{money(item.amount)}</td>
                                        <td><span className={`status ${statusClass(item.status)}`}>{statusLabel(item.status)}</span></td>
                                        <td>{new Date(item.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </>
            )}
        </section>
    );
}

function MyDetailsSection({ user, onUserUpdate, title = 'My details', subtitle = 'Manage your name, email, and WhatsApp number.', showRoleType = false }) {
    const [profile, setProfile] = useState({ name: user?.name || '', email: user?.email || '', phone: user?.phone || '', roleType: user?.roleType || 'Editor' });
    const [profileStatus, setProfileStatus] = useState('');
    const loadedRef = useRef(false);

    useEffect(() => {
        if (loadedRef.current) return;
        api('/api/me').then((me) => {
            if (!me || loadedRef.current) return;
            loadedRef.current = true;
            setProfile({ name: me.name || '', email: me.email || '', phone: me.phone || '', roleType: me.roleType || 'Editor' });
        }).catch(() => undefined);
    }, []);

    const saveProfile = async (event) => {
        event.preventDefault();
        setProfileStatus('Saving…');
        try {
            const payload = showRoleType ? profile : { name: profile.name, email: profile.email, phone: profile.phone };
            const updated = await api('/api/me', { method: 'PATCH', body: JSON.stringify(payload) });
            const nextUser = { id: updated._id, name: updated.name, email: updated.email, phone: updated.phone || '', role: updated.role, roleType: updated.roleType || 'Editor', allowedRoles: updated.allowedRoles || user?.allowedRoles || [updated.role] };
            localStorage.setItem('frameflow_user', JSON.stringify(nextUser));
            if (onUserUpdate) onUserUpdate(nextUser);
            setProfile({ name: updated.name || '', email: updated.email || '', phone: updated.phone || '', roleType: updated.roleType || 'Editor' });
            setProfileStatus('Your details saved successfully.');
        } catch (e) { setProfileStatus(e.message); }
    };

    return <>
        <Header title={title} subtitle={subtitle} />
        <div className="settings-grid">
            <form className="settings-card" onSubmit={saveProfile}>
                <div className="settings-heading">
                    <div className="avatar large">{profile.name?.charAt(0)?.toUpperCase() || 'U'}</div>
                    <div><p className="eyebrow">USER INFORMATION</p><h2>Contact &amp; profile</h2></div>
                </div>
                <label>Full name<input required value={profile.name} onChange={(e) => setProfile({ ...profile, name: e.target.value })} /></label>
                <label>Email address<input required type="email" value={profile.email} onChange={(e) => setProfile({ ...profile, email: e.target.value })} /></label>
                <label>WhatsApp / Phone number<input required type="tel" value={profile.phone} onChange={(e) => setProfile({ ...profile, phone: e.target.value })} placeholder="919876543210" /></label>
                {showRoleType && (
                    <div className="role-type-field">
                        <span>Role type</span>
                        <div className="role-type-cards" role="radiogroup" aria-label="Role type">
                            {[
                                ['Editor', '✂', 'Video editing & cuts'],
                                ['Designer', '✦', 'Motion & graphics']
                            ].map(([val, icon, desc]) => (
                                <button
                                    key={val}
                                    type="button"
                                    role="radio"
                                    aria-checked={profile.roleType === val}
                                    className={`role-type-card ${profile.roleType === val ? 'active' : ''}`}
                                    onClick={() => setProfile({ ...profile, roleType: val })}
                                >
                                    <span className="role-type-icon">{icon}</span>
                                    <div>
                                        <strong>{val}</strong>
                                        <small>{desc}</small>
                                    </div>
                                    <i className="role-type-check">{profile.roleType === val ? '✓' : ''}</i>
                                </button>
                            ))}
                        </div>
                    </div>
                )}
                {profileStatus && <div className="settings-status">{profileStatus}</div>}
                <div className="settings-actions"><button className="primary" type="submit">Save my details</button></div>
            </form>
            <aside className="notification-card">
                <p className="eyebrow">ACCOUNT STATUS</p>
                <h2>Notification channels</h2>
                <div className="channel-row"><span>✉</span><div><strong>Email</strong><small>{profile.email || 'Not set'}</small></div></div>
                <div className="channel-row"><span>◉</span><div><strong>WhatsApp</strong><small>{profile.phone || 'Not set'}</small></div></div>
                <div className="channel-row"><span>{getRoleOption(user?.role).icon}</span><div><strong>Role</strong><small>{showRoleType ? (profile.roleType || 'Editor') : getRoleOption(user?.role).label}</small></div></div>
            </aside>
        </div>
    </>;
}

function ProjectChatModal({ project, currentUser, onClose, reworkMode = false, onReworkSent }) {
    const [messages, setMessages] = useState([]);
    const [loading, setLoading] = useState(true);
    const [text, setText] = useState('');
    const [sending, setSending] = useState(false);
    const [chatError, setChatError] = useState('');
    const [recording, setRecording] = useState(false);
    const [recordSeconds, setRecordSeconds] = useState(0);
    const [audioBlob, setAudioBlob] = useState(null);
    const [audioUrl, setAudioUrl] = useState('');
    const recorderRef = useRef(null);
    const streamRef = useRef(null);
    const timerRef = useRef(null);
    const chunksRef = useRef([]);
    const listEndRef = useRef(null);

    const partnerName = ['admin', 'project_manager', 'client'].includes(currentUser?.role)
        ? (project.assignedEditor?.name || 'Assigned Editor')
        : (project.createdBy?.name || project.clientName || 'Client');

    const stopTracks = () => {
        if (timerRef.current) {
            window.clearInterval(timerRef.current);
            timerRef.current = null;
        }
        if (streamRef.current) {
            streamRef.current.getTracks().forEach((track) => track.stop());
            streamRef.current = null;
        }
    };

    const clearVoice = () => {
        if (audioUrl) URL.revokeObjectURL(audioUrl);
        setAudioUrl('');
        setAudioBlob(null);
        setRecordSeconds(0);
    };

    const chatFailCountRef = useRef(0);
    const loadMessages = async (silent = false) => {
        try {
            const list = await api(`/api/projects/${project._id}/messages`);
            chatFailCountRef.current = 0;
            setMessages(list);
            setChatError('');
        } catch (err) {
            chatFailCountRef.current += 1;
            if (!silent || chatFailCountRef.current >= 2) {
                setChatError(err.message);
            }
        } finally {
            setLoading(false);
        }
    };
    const loadMessagesRef = useRef(loadMessages);
    loadMessagesRef.current = loadMessages;

    useEffect(() => {
        loadMessagesRef.current(false);
        const poll = window.setInterval(() => loadMessagesRef.current(true), 2500);
        return () => {
            window.clearInterval(poll);
            if (recorderRef.current && recorderRef.current.state !== 'inactive') {
                recorderRef.current.onstop = null;
                recorderRef.current.stop();
            }
            stopTracks();
        };
    }, [project._id]);

    useEffect(() => () => {
        if (audioUrl) URL.revokeObjectURL(audioUrl);
    }, [audioUrl]);

    useEffect(() => {
        listEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, [messages.length]);

    const startRecording = async () => {
        setChatError('');
        if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
            setChatError('Voice recording is not supported in this browser.');
            return;
        }
        try {
            clearVoice();
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            streamRef.current = stream;
            const mimeType = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : '';
            const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
            chunksRef.current = [];
            recorder.ondataavailable = (e) => {
                if (e.data?.size > 0) chunksRef.current.push(e.data);
            };
            recorder.onstop = () => {
                const finalType = recorder.mimeType || 'audio/webm';
                const blob = new Blob(chunksRef.current, { type: finalType });
                setAudioBlob(blob);
                setAudioUrl(URL.createObjectURL(blob));
                stopTracks();
                setRecording(false);
            };
            recorderRef.current = recorder;
            recorder.start();
            setRecordSeconds(0);
            setRecording(true);
            timerRef.current = window.setInterval(() => setRecordSeconds((s) => s + 1), 1000);
        } catch {
            stopTracks();
            setChatError('Microphone access denied. Allow mic permission to record voice notes.');
        }
    };

    const stopRecording = () => {
        if (recorderRef.current && recorderRef.current.state !== 'inactive') {
            recorderRef.current.stop();
        } else {
            stopTracks();
            setRecording(false);
        }
    };

    const sendMessage = async (event) => {
        event.preventDefault();
        if (recording || sending) return;
        const trimmed = text.trim();
        if (!trimmed && !audioBlob) return;
        setSending(true);
        setChatError('');
        try {
            const body = new FormData();
            if (trimmed) body.append('text', trimmed);
            if (audioBlob) {
                const ext = audioBlob.type.includes('mp4') ? 'm4a' : audioBlob.type.includes('ogg') ? 'ogg' : 'webm';
                body.append('voiceNote', audioBlob, `chat-voice.${ext}`);
            }
            if (reworkMode) {
                const res = await api(`/api/projects/${project._id}/client-rework`, { method: 'POST', body });
                if (res?.message) setMessages((prev) => [...prev, res.message]);
                if (onReworkSent) onReworkSent(res);
            } else {
                const created = await api(`/api/projects/${project._id}/messages`, { method: 'POST', body });
                setMessages((prev) => [...prev, created]);
            }
            setText('');
            clearVoice();
        } catch (err) {
            setChatError(err.message);
        } finally {
            setSending(false);
        }
    };

    return (
        <div className="payout-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget && !sending) onClose(); }}>
            <section className="payout-dialog chat-dialog" role="dialog" aria-modal="true" aria-labelledby="chat-title">
                <div className="payout-dialog-heading">
                    <div>
                        <p className="eyebrow">{reworkMode ? 'REWORK CHAT · CLIENT TO EDITOR' : 'PRIVATE PROJECT CHAT'}</p>
                        <h2 id="chat-title">{project.name}</h2>
                        <small>{reworkMode ? `Send text or voice rework changes directly to ${partnerName}` : `Private conversation with ${partnerName}`}</small>
                    </div>
                    <button type="button" className="payout-close" aria-label="Close chat" disabled={sending} onClick={onClose}>×</button>
                </div>
                {chatError && <div className="alert">{chatError}</div>}
                <div className="chat-messages">
                    {loading ? (
                        <div className="chat-empty">Loading messages…</div>
                    ) : messages.length === 0 ? (
                        <div className="chat-empty">{reworkMode ? `Explain your rework edits in text or record a voice note for ${partnerName}.` : `Private chat with ${partnerName}. Send a message or voice note to coordinate this edit.`}</div>
                    ) : (
                        messages.map((msg) => {
                            const isMine = String(msg.sender?._id || msg.sender) === String(currentUser?.id || currentUser?._id);
                            return (
                                <div className={`chat-bubble ${isMine ? 'is-mine' : 'is-theirs'}`} key={msg._id}>
                                    <div className="chat-bubble-meta">
                                        <strong>{isMine ? 'You' : (msg.sender?.name || msg.senderRole)}</strong>
                                        <span>{new Date(msg.createdAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}</span>
                                    </div>
                                    {msg.text && <p>{msg.text}</p>}
                                    {msg.voiceNoteUrl && <audio className="voice-player chat-audio" controls src={msg.voiceNoteUrl} preload="metadata" />}
                                </div>
                            );
                        })
                    )}
                    <div ref={listEndRef} />
                </div>
                <form className="chat-form" onSubmit={sendMessage}>
                    {recording && (
                        <div className="chat-recording-bar">
                            <span className="voice-rec-badge"><i></i> Recording {pad2(Math.floor(recordSeconds / 60))}:{pad2(recordSeconds % 60)}</span>
                            <button type="button" className="primary compact voice-stop-btn" onClick={stopRecording}>⏹ Stop</button>
                        </div>
                    )}
                    {audioUrl && !recording && (
                        <div className="chat-voice-preview">
                            <audio className="voice-player" controls src={audioUrl} />
                            <button type="button" className="secondary compact payout-delete" onClick={clearVoice}>Remove</button>
                        </div>
                    )}
                    <div className="chat-input-row">
                        <button type="button" className="secondary chat-mic-btn" title="Record voice note" disabled={sending || recording} onClick={startRecording}>🎙</button>
                        <input
                            placeholder={reworkMode ? `Write or record rework changes for ${partnerName}…` : `Message ${partnerName}…`}
                            value={text}
                            disabled={sending || recording}
                            onChange={(e) => setText(e.target.value)}
                        />
                        <button type="submit" className="primary" disabled={sending || recording || (!text.trim() && !audioBlob)}>
                            {sending ? 'Sending…' : reworkMode ? 'Send rework →' : 'Send →'}
                        </button>
                    </div>
                </form>
            </section>
        </div>
    );
}

function PersonalChatSection({ user, initialPeerId = '' }) {
    const [peers, setPeers] = useState([]);
    const [selectedPeerId, setSelectedPeerId] = useState(initialPeerId || '');
    const [messages, setMessages] = useState([]);
    const [loadingPeers, setLoadingPeers] = useState(true);
    const [loadingMsgs, setLoadingMsgs] = useState(false);
    const [text, setText] = useState('');
    const [sending, setSending] = useState(false);
    const [chatError, setChatError] = useState('');
    const [recording, setRecording] = useState(false);
    const [recordSeconds, setRecordSeconds] = useState(0);
    const [audioBlob, setAudioBlob] = useState(null);
    const [audioUrl, setAudioUrl] = useState('');
    const recorderRef = useRef(null);
    const streamRef = useRef(null);
    const timerRef = useRef(null);
    const chunksRef = useRef([]);
    const listEndRef = useRef(null);

    useEffect(() => {
        if (initialPeerId) setSelectedPeerId(initialPeerId);
    }, [initialPeerId]);

    const stopTracks = () => {
        if (timerRef.current) {
            window.clearInterval(timerRef.current);
            timerRef.current = null;
        }
        if (streamRef.current) {
            streamRef.current.getTracks().forEach((track) => track.stop());
            streamRef.current = null;
        }
    };

    const clearVoice = () => {
        if (audioUrl) URL.revokeObjectURL(audioUrl);
        setAudioUrl('');
        setAudioBlob(null);
        setRecordSeconds(0);
    };

    useEffect(() => () => {
        if (recorderRef.current && recorderRef.current.state !== 'inactive') {
            recorderRef.current.onstop = null;
            recorderRef.current.stop();
        }
        stopTracks();
    }, []);

    useEffect(() => () => {
        if (audioUrl) URL.revokeObjectURL(audioUrl);
    }, [audioUrl]);

    useEffect(() => {
        let cancelled = false;
        const loadPeers = async (silent = false) => {
            if (!silent) setLoadingPeers(true);
            try {
                const list = await api('/api/chat/peers');
                if (cancelled) return;
                setPeers(list);
                setSelectedPeerId((prev) => prev || list[0]?._id || '');
            } catch (e) {
                if (!cancelled && !silent) setChatError(e.message);
            } finally {
                if (!cancelled && !silent) setLoadingPeers(false);
            }
        };
        loadPeers(false);
        const t = window.setInterval(() => loadPeers(true), 6000);
        return () => {
            cancelled = true;
            window.clearInterval(t);
        };
    }, []);

    useEffect(() => {
        if (!selectedPeerId) {
            setMessages([]);
            return undefined;
        }
        let cancelled = false;
        const loadThread = async (silent = false) => {
            if (!silent) setLoadingMsgs(true);
            try {
                const data = await api(`/api/chat/direct/${selectedPeerId}`);
                if (cancelled) return;
                setMessages(data.messages || []);
                setChatError('');
            } catch (e) {
                if (!cancelled && !silent) setChatError(e.message);
            } finally {
                if (!cancelled && !silent) setLoadingMsgs(false);
            }
        };
        loadThread(false);
        const poll = window.setInterval(() => loadThread(true), 3000);
        return () => {
            cancelled = true;
            window.clearInterval(poll);
        };
    }, [selectedPeerId]);

    useEffect(() => {
        listEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, [messages.length]);

    const startRecording = async () => {
        setChatError('');
        if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
            setChatError('Voice recording is not supported in this browser.');
            return;
        }
        try {
            clearVoice();
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            streamRef.current = stream;
            const mimeType = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : '';
            const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
            chunksRef.current = [];
            recorder.ondataavailable = (e) => { if (e.data?.size > 0) chunksRef.current.push(e.data); };
            recorder.onstop = () => {
                const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
                setAudioBlob(blob);
                setAudioUrl(URL.createObjectURL(blob));
                stopTracks();
                setRecording(false);
            };
            recorderRef.current = recorder;
            recorder.start();
            setRecordSeconds(0);
            setRecording(true);
            timerRef.current = window.setInterval(() => setRecordSeconds((s) => s + 1), 1000);
        } catch {
            stopTracks();
            setChatError('Microphone access denied.');
        }
    };

    const stopRecording = () => {
        if (recorderRef.current && recorderRef.current.state !== 'inactive') {
            recorderRef.current.stop();
        } else {
            stopTracks();
            setRecording(false);
        }
    };

    const sendDirect = async (event) => {
        event.preventDefault();
        if (!selectedPeerId || sending || recording) return;
        const trimmed = text.trim();
        if (!trimmed && !audioBlob) return;
        setSending(true);
        setChatError('');
        try {
            const body = new FormData();
            if (trimmed) body.append('text', trimmed);
            if (audioBlob) {
                const ext = audioBlob.type.includes('mp4') ? 'm4a' : audioBlob.type.includes('ogg') ? 'ogg' : 'webm';
                body.append('voiceNote', audioBlob, `direct-voice.${ext}`);
            }
            const created = await api(`/api/chat/direct/${selectedPeerId}`, { method: 'POST', body });
            setMessages((prev) => [...prev, created]);
            setText('');
            clearVoice();
        } catch (e) {
            setChatError(e.message);
        } finally {
            setSending(false);
        }
    };

    const activePeer = peers.find((p) => String(p._id) === String(selectedPeerId));
    const isClient = user?.role === 'client';

    return <>
        <Header
            title="Personal chat"
            subtitle={isClient ? 'Private 1-on-1 chat (text & voice) with your assigned Editors.' : 'Private 1-on-1 chat (text & voice) with your assigned Clients.'}
        />
        {chatError && <div className="alert page-alert">{chatError}</div>}
        {loadingPeers ? (
            <div className="empty wallet-empty-card"><strong>Loading contacts…</strong></div>
        ) : peers.length === 0 ? (
            <div className="empty wallet-empty-card">
                <strong>No personal chat contacts yet</strong>
                <p>{isClient ? 'Once your Project Manager assigns editors to you, you can chat directly with them here.' : 'Once a Project Manager assigns you to a client, you can chat directly with that client here.'}</p>
            </div>
        ) : (
            <div className="personal-chat-shell">
                <aside className="personal-chat-peers">
                    <p className="eyebrow">{isClient ? 'ASSIGNED EDITORS' : 'ASSIGNED CLIENTS'}</p>
                    <div className="peer-list">
                        {peers.map((peer) => (
                            <button
                                key={peer._id}
                                type="button"
                                className={`peer-item ${String(selectedPeerId) === String(peer._id) ? 'active' : ''}`}
                                onClick={() => setSelectedPeerId(peer._id)}
                            >
                                <div className="avatar">{peer.name?.charAt(0)?.toUpperCase() || 'U'}</div>
                                <div>
                                    <strong>{peer.name}</strong>
                                    <small>{peer.role === 'editor' ? (peer.roleType || 'Editor') : 'Client'}</small>
                                </div>
                            </button>
                        ))}
                    </div>
                </aside>
                <section className="personal-chat-thread">
                    <div className="personal-chat-head">
                        <div>
                            <strong>{activePeer?.name || 'Select contact'}</strong>
                            <small>{activePeer?.email || ''}</small>
                        </div>
                        <span className="monthly-badge is-live">● Private 1-on-1</span>
                    </div>
                    <div className="chat-messages personal-chat-messages">
                        {loadingMsgs ? (
                            <div className="chat-empty">Loading conversation…</div>
                        ) : messages.length === 0 ? (
                            <div className="chat-empty">Start a private conversation with {activePeer?.name || 'your contact'} using text or voice note.</div>
                        ) : messages.map((msg) => {
                            const isMine = String(msg.sender?._id || msg.sender) === String(user?.id || user?._id);
                            return (
                                <div className={`chat-bubble ${isMine ? 'is-mine' : 'is-theirs'}`} key={msg._id}>
                                    <div className="chat-bubble-meta">
                                        <strong>{isMine ? 'You' : (msg.sender?.name || msg.senderRole)}</strong>
                                        <span>{new Date(msg.createdAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}</span>
                                    </div>
                                    {msg.text && <p>{msg.text}</p>}
                                    {msg.voiceNoteUrl && <audio className="voice-player chat-audio" controls src={msg.voiceNoteUrl} preload="metadata" />}
                                </div>
                            );
                        })}
                        <div ref={listEndRef} />
                    </div>
                    <form className="chat-form" onSubmit={sendDirect}>
                        {recording && (
                            <div className="chat-recording-bar">
                                <span className="voice-rec-badge"><i></i> Recording {pad2(Math.floor(recordSeconds / 60))}:{pad2(recordSeconds % 60)}</span>
                                <button type="button" className="primary compact voice-stop-btn" onClick={stopRecording}>⏹ Stop</button>
                            </div>
                        )}
                        {audioUrl && !recording && (
                            <div className="chat-voice-preview">
                                <audio className="voice-player" controls src={audioUrl} />
                                <button type="button" className="secondary compact payout-delete" onClick={clearVoice}>Remove</button>
                            </div>
                        )}
                        <div className="chat-input-row">
                            <button type="button" className="secondary chat-mic-btn" title="Record voice note" disabled={sending || recording} onClick={startRecording}>🎙</button>
                            <input
                                placeholder={`Message ${activePeer?.name || ''}…`}
                                value={text}
                                disabled={sending || recording || !selectedPeerId}
                                onChange={(e) => setText(e.target.value)}
                            />
                            <button type="submit" className="primary" disabled={sending || recording || !selectedPeerId || (!text.trim() && !audioBlob)}>
                                {sending ? 'Sending…' : 'Send →'}
                            </button>
                        </div>
                    </form>
                </section>
            </div>
        )}
    </>;
}

function ProjectCard({ project, submission, nowMs, onViewDetails, onOpenChat, onSubmit, submittingId }) {
    const [link, setLink] = useState('');
    const countdown = formatCountdown(project.deadline, nowMs);
    const isWorking = project.status === 'In Progress' || project.status === 'Revision Requested';
    const isSubmittedOrDone = ['Submitted', 'Admin Approved', 'Completed'].includes(project.status);
    const isThisSubmitting = submittingId === project._id;

    const handleCardSubmit = async () => {
        const ok = await onSubmit(project, link);
        if (ok) setLink('');
    };

    return <article className={`project-card ${project.status === 'Open' ? 'project-available' : ''}`}>
        <div className="card-head"><span className={`status ${statusClass(project.status)}`}>{statusLabel(project.status)}</span>{project.amount != null && <strong>{money(project.amount)}</strong>}</div>
        <p className="client-name">{project.clientName}</p><h3>{project.name}</h3><p className="description">{project.description}</p>
        {project.briefVoiceUrl && <div className="brief-voice-inline"><small>🎙 Client voice brief</small><audio className="voice-player" controls src={project.briefVoiceUrl} preload="metadata" /></div>}
        {(project.footageLink || project.referenceLink) && (
            <div className="project-detail-links card-drive-links">
                {project.footageLink && <a className="video-link" href={project.footageLink} target="_blank" rel="noreferrer">📁 Footage Drive ↗</a>}
                {project.referenceLink && <a className="video-link" href={project.referenceLink} target="_blank" rel="noreferrer">▶ Reference ↗</a>}
            </div>
        )}
        <div className="project-meta"><span>◷ Due {formatDeadline(project.deadline)}</span><span>{project.referenceLink ? '▶ Reference included' : '▶ Brief ready'}</span></div>
        {project.status === 'Revision Requested' && (submission?.comment || submission?.voiceNoteUrl) && (
            <div className="revision-note">
                <strong>⚠ Rework requested:</strong> {submission.comment || 'Listen to the voice instructions below and upload your updated edit.'}
                {submission.voiceNoteUrl && <audio className="voice-player" controls src={submission.voiceNoteUrl} preload="metadata" />}
            </div>
        )}
        {isWorking && (
            <div className={`countdown-banner ${countdown.expired ? 'is-expired' : countdown.urgent ? 'is-urgent' : ''}`}>
                <span>{countdown.expired ? '⚠ Deadline ended' : project.status === 'Revision Requested' ? '◷ Rework time left' : '◷ Time remaining'}</span>
                <strong>{countdown.label}</strong>
            </div>
        )}
        {isSubmittedOrDone && (
            <div className="countdown-banner is-submitted">
                <span>✓ {project.status === 'Completed' ? 'Completed & credited' : project.status === 'Admin Approved' ? 'Approved · awaiting client' : 'Sent to Client for review'}</span>
                <strong>{project.status}</strong>
            </div>
        )}
        {isSubmittedOrDone && submission?.link && (
            <a className="video-link card-submitted-link" href={submission.link} target="_blank" rel="noreferrer">Submitted video ↗</a>
        )}
        {project.status === 'Open' && onViewDetails && <button type="button" className="primary full" onClick={() => onViewDetails(project)}>Details <span>→</span></button>}
        {isWorking && onSubmit && <>
            <div className="submit-row">
                <input placeholder={project.status === 'Revision Requested' ? 'Paste updated Drive or YouTube link' : 'Paste Drive or YouTube link'} value={link} disabled={countdown.expired || isThisSubmitting} onChange={(e) => setLink(e.target.value)} />
                <button type="button" className="primary" disabled={countdown.expired || isThisSubmitting} onClick={handleCardSubmit}>{isThisSubmitting ? 'Sending…' : project.status === 'Revision Requested' ? 'Upload again' : 'Submit'}</button>
            </div>
            {countdown.expired && <small className="countdown-expired-note">00:00:00 reached — contact client/manager to extend deadline.</small>}
            <div className="card-footer-actions">
                {onViewDetails && <button type="button" className="secondary compact" onClick={() => onViewDetails(project)}>Details</button>}
                {onOpenChat && <button type="button" className="secondary compact" onClick={() => onOpenChat(project)}>💬 Chat with Client</button>}
            </div>
        </>}
        {isSubmittedOrDone && (
            <div className="card-footer-actions">
                {onViewDetails && <button type="button" className="secondary compact" onClick={() => onViewDetails(project)}>Details</button>}
                {onOpenChat && <button type="button" className="secondary compact" onClick={() => onOpenChat(project)}>💬 Chat with Client</button>}
            </div>
        )}
    </article>;
}

function EditorView({ onBusy, page, user, onUserUpdate, onNavigate }) {
    const [projects, setProjects] = useState([]);
    const [submissions, setSubmissions] = useState([]);
    const [monthlySummary, setMonthlySummary] = useState(null);
    const [summaryMonth, setSummaryMonth] = useState('');
    const [submittingId, setSubmittingId] = useState(null);
    const [selectedProject, setSelectedProject] = useState(null);
    const [chatProject, setChatProject] = useState(null);
    const [chatPeerId, setChatPeerId] = useState('');
    const [modalLink, setModalLink] = useState('');
    const [modalError, setModalError] = useState('');
    const [nowMs, setNowMs] = useState(() => Date.now());
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [filter, setFilter] = useState('All');

    const failCountRef = useRef(0);
    const load = async (silent = false, targetMonth = summaryMonth) => {
        try {
            const monthQuery = targetMonth ? `?month=${encodeURIComponent(targetMonth)}` : '';
            const [p, s, ms] = await Promise.all([
                api('/api/projects'),
                api('/api/submissions'),
                api(`/api/editor/monthly-summary${monthQuery}`)
            ]);
            failCountRef.current = 0;
            setProjects(p);
            setSubmissions(s);
            setMonthlySummary(ms);
            if (!targetMonth && ms?.monthKey) setSummaryMonth(ms.monthKey);
            setError('');
        }
        catch (err) {
            failCountRef.current += 1;
            if (!silent || failCountRef.current >= 2) {
                setError(err.message);
            }
        }
    };
    const loadRef = useRef(load);
    loadRef.current = load;
    useEffect(() => {
        const refreshTimer = window.setInterval(() => loadRef.current(true), 5000);
        const tickTimer = window.setInterval(() => setNowMs(Date.now()), 1000);
        return () => {
            window.clearInterval(refreshTimer);
            window.clearInterval(tickTimer);
        };
    }, []);
    useEffect(() => {
        setError('');
        loadRef.current(false, summaryMonth);
    }, [page, summaryMonth]);

    const claim = async (project) => {
        onBusy(true);
        setError('');
        setNotice('');
        try {
            await api(`/api/projects/${project._id}/claim`, { method: 'POST', body: '{}' });
            setSelectedProject(null);
            await load();
            setNotice(`Accepted "${project.name}". Submit your Drive/YouTube link before the timer reaches 00:00:00.`);
            onNavigate('projects');
        }
        catch (err) { setError(err.message); }
        finally { onBusy(false); }
    };
    const submit = async (project, link, fromModal = false) => {
        const normalized = normalizeSubmissionLink(link);
        if (!normalized) {
            const msg = 'Paste a Google Drive or YouTube link before submitting.';
            if (fromModal) setModalError(msg); else setError(msg);
            return false;
        }
        if (!isValidSubmissionLink(normalized)) {
            const msg = 'Only a valid Google Drive or YouTube video/folder link is allowed.';
            if (fromModal) setModalError(msg); else setError(msg);
            return false;
        }
        setSubmittingId(project._id);
        setError('');
        setModalError('');
        setNotice('');
        try {
            await api(`/api/projects/${project._id}/submissions`, { method: 'POST', body: JSON.stringify({ link: normalized }) });
            setModalLink('');
            setModalError('');
            setSelectedProject(null);
            await load();
            setNotice(`Submitted "${project.name}" — sent to Client for review.`);
            return true;
        }
        catch (err) {
            if (fromModal) setModalError(err.message);
            setError(err.message);
            return false;
        }
        finally { setSubmittingId(null); }
    };

    const openProjects = projects.filter((project) => project.status === 'Open');
    const mine = projects.filter((project) => project.status !== 'Open');
    const filtered = filter === 'All' ? mine : filter === 'Submitted' ? mine.filter((project) => ['Submitted', 'Revision Requested'].includes(project.status)) : mine.filter((project) => project.status === filter);
    const videosDoneThisMonth = Number(monthlySummary?.videosDone ?? mine.filter((project) => project.status === 'Completed').length);
    const monthPayAmount = Number(monthlySummary?.payAmount ?? 0);
    const monthLabel = monthlySummary?.monthLabel || 'This Month';
    const availableMonths = Array.isArray(monthlySummary?.availableMonths) ? monthlySummary.availableMonths : [];

    const latestSubmissionByProject = submissions.reduce((acc, item) => {
        const pid = String(item.project?._id || item.project || '');
        if (pid && !acc[pid]) acc[pid] = item;
        return acc;
    }, {});

    return <>
        {error && <div className="alert page-alert">{error}</div>}
        {notice && <div className="login-notice page-alert" role="status">{notice}</div>}
        {page === 'marketplace' && <>
            <Header title="Project marketplace" subtitle="Choose from the latest available editing projects." />
            {Array.isArray(user?.assignedClients) && user.assignedClients.length > 0 && (
                <div className="login-notice page-alert admin-notice-banner" role="status">
                    <span>🔒 Permanent editor for: <strong>{user.assignedClients.map((c) => c.name).join(', ')}</strong> — showing only their projects.</span>
                </div>
            )}
            {openProjects.length > 0 && <div className="marketplace-alert" role="alert"><span className="alert-bell">🔔</span><div><strong>{openProjects.length} new project{openProjects.length === 1 ? '' : 's'} available</strong><p>Open Details to review brief, footage &amp; deadline before accepting.</p></div><b>{openProjects.length}</b></div>}
            <div className="market-summary"><div><small>Available projects</small><strong>{openProjects.length}</strong></div><div><small>My active work</small><strong>{mine.filter((project) => project.status !== 'Completed').length}</strong></div><div><small>Completed ({monthLabel})</small><strong>{videosDoneThisMonth}</strong></div></div>
            <div className="section-head"><div><p className="eyebrow">AVAILABLE NOW</p><h2>Open projects <span>{openProjects.length}</span></h2></div></div>
            <div className="project-grid">{openProjects.map((project) => <ProjectCard key={project._id} project={project} nowMs={nowMs} onViewDetails={(p) => { setModalLink(''); setModalError(''); setSelectedProject(p); }} />)}{openProjects.length === 0 && <div className="empty">No open projects right now.</div>}</div>
        </>}
        {page === 'projects' && <>
            <Header title="My projects" subtitle="Track your videos, deadlines, and monthly pay summary." />
            {Array.isArray(user?.assignedClients) && user.assignedClients.length > 0 && (
                <div className="login-notice page-alert admin-notice-banner" role="status">
                    <span>🔒 Permanent editor for: <strong>{user.assignedClients.map((c) => c.name).join(', ')}</strong> — new uploads from your client auto-assign directly here.</span>
                </div>
            )}
            <section className="editor-monthly-strip" aria-label="Monthly videos and pay">
                <div className="editor-monthly-copy">
                    <p className="eyebrow">THIS MONTH SUMMARY · {monthLabel.toUpperCase()}</p>
                    <h2>Monthly work &amp; pay</h2>
                    <small>{monthlySummary?.rateConfigured ? `Pay rate: ${money(monthlySummary.ratePerVideo)} per completed video` : 'Pay updates once Project Manager sets your per-video rate'}</small>
                </div>
                <div className="editor-monthly-stats">
                    <div className="editor-monthly-box">
                        <small>Videos done</small>
                        <strong>{videosDoneThisMonth}</strong>
                    </div>
                    <div className="editor-monthly-box is-pay">
                        <small>Your pay ({monthLabel})</small>
                        <strong>{money(monthPayAmount)}</strong>
                    </div>
                    {availableMonths.length > 0 && (
                        <label className="editor-month-select-wrap">
                            <small>Month</small>
                            <select value={summaryMonth || monthlySummary?.monthKey || ''} onChange={(e) => setSummaryMonth(e.target.value)}>
                                {availableMonths.map((mk) => (
                                    <option key={mk} value={mk}>{mk}</option>
                                ))}
                            </select>
                        </label>
                    )}
                </div>
            </section>
            <div className="project-summary-bar">
                <div><small>Total projects</small><strong>{mine.length}</strong></div>
                <div><small>In progress</small><strong>{mine.filter((project) => project.status === 'In Progress').length}</strong></div>
                <div><small>Submitted</small><strong>{mine.filter((project) => ['Submitted', 'Revision Requested'].includes(project.status)).length}</strong></div>
                <div><small>Completed</small><strong>{mine.filter((project) => project.status === 'Completed').length}</strong></div>
            </div>
            <div className="status-filter" role="tablist">
                {[['All', mine.length], ['In Progress', mine.filter((p) => p.status === 'In Progress').length], ['Submitted', mine.filter((p) => ['Submitted', 'Revision Requested'].includes(p.status)).length], ['Completed', mine.filter((p) => p.status === 'Completed').length]].map(([label, count]) => <button key={label} type="button" className={filter === label ? 'active' : ''} aria-selected={filter === label} onClick={() => setFilter(label)}><span>{label}</span><b>{count}</b></button>)}
            </div>
            <div className="project-grid">{filtered.map((project) => <ProjectCard key={project._id} project={project} submission={latestSubmissionByProject[project._id]} nowMs={nowMs} onViewDetails={(p) => { setModalLink(''); setModalError(''); setSelectedProject(p); }} onOpenChat={(p) => setChatProject(p)} onSubmit={submit} submittingId={submittingId} />)}{filtered.length === 0 && <div className="empty"><strong>No projects here</strong><p>Accepted projects will appear here with their live deadline timer.</p></div>}</div>
        </>}
        {page === 'chat' && <PersonalChatSection user={user} initialPeerId={chatPeerId} />}
        {page === 'settings' && <MyDetailsSection user={user} onUserUpdate={onUserUpdate} title="My details" subtitle="Manage your name, email, WhatsApp number, and specialty." showRoleType />}
        {selectedProject && (() => {
            const activeProject = projects.find((item) => item._id === selectedProject._id) || selectedProject;
            const modalCountdown = formatCountdown(activeProject.deadline, nowMs);
            const modalSubmission = latestSubmissionByProject[activeProject._id];
            const canSubmitInModal = activeProject.status === 'In Progress' || activeProject.status === 'Revision Requested';
            const isAlreadySubmitted = ['Submitted', 'Admin Approved', 'Completed'].includes(activeProject.status);
            return <div className="payout-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) setSelectedProject(null); }}>
                <section className="payout-dialog project-detail-dialog" role="dialog" aria-modal="true" aria-labelledby="project-detail-title">
                    <div className="payout-dialog-heading">
                        <div>
                            <p className="eyebrow">{activeProject.clientName}</p>
                            <h2 id="project-detail-title">{activeProject.name}</h2>
                        </div>
                        <button type="button" className="payout-close" aria-label="Close project details" onClick={() => setSelectedProject(null)}>×</button>
                    </div>
                    <div className="project-detail-badges">
                        <span className={`status ${statusClass(activeProject.status)}`}>{statusLabel(activeProject.status)}</span>
                    </div>
                    {activeProject.status === 'Revision Requested' && (modalSubmission?.comment || modalSubmission?.voiceNoteUrl) && (
                        <div className="revision-note">
                            <strong>⚠ Rework feedback:</strong> {modalSubmission.comment || 'Listen to the voice message below.'}
                            {modalSubmission.voiceNoteUrl && <audio className="voice-player" controls src={modalSubmission.voiceNoteUrl} preload="metadata" />}
                        </div>
                    )}
                    <div className={`countdown-banner ${isAlreadySubmitted ? 'is-submitted' : modalCountdown.expired ? 'is-expired' : modalCountdown.urgent ? 'is-urgent' : ''}`}>
                        <span>{isAlreadySubmitted ? `✓ ${activeProject.status}` : modalCountdown.expired ? '⚠ Deadline ended' : activeProject.status === 'Open' ? '◷ Time given until deadline' : '◷ Reverse countdown'}</span>
                        <strong>{isAlreadySubmitted ? formatDeadline(activeProject.deadline) : modalCountdown.label}</strong>
                    </div>
                    <dl className="editor-detail-grid">
                        <div><dt>Client</dt><dd>{activeProject.clientName || 'Client'}</dd></div>
                        <div><dt>Deadline</dt><dd>{formatDeadline(activeProject.deadline)}</dd></div>
                    </dl>
                    <div className="project-detail-brief">
                        <strong>Project brief</strong>
                        <p>{activeProject.description}</p>
                        {activeProject.briefVoiceUrl && (
                            <div className="brief-voice-inline">
                                <small>🎙 Client voice instructions</small>
                                <audio className="voice-player" controls src={activeProject.briefVoiceUrl} preload="metadata" />
                            </div>
                        )}
                    </div>
                    <div className="project-detail-links">
                        {activeProject.footageLink && <a className="video-link" href={activeProject.footageLink} target="_blank" rel="noreferrer">📁 Open raw footage ↗</a>}
                        {activeProject.referenceLink && <a className="video-link" href={activeProject.referenceLink} target="_blank" rel="noreferrer">▶ Open reference video ↗</a>}
                    </div>
                    {canSubmitInModal && (
                        <form className="project-detail-submit" onSubmit={(e) => { e.preventDefault(); submit(activeProject, modalLink, true); }}>
                            {modalError && <div className="alert">{modalError}</div>}
                            <label className="payout-field">{activeProject.status === 'Revision Requested' ? 'Upload updated video link (Google Drive / YouTube)' : 'Final video link (Google Drive / YouTube)'}
                                <div className="submit-row">
                                    <input required placeholder="https://drive.google.com/..." value={modalLink} disabled={modalCountdown.expired || submittingId === activeProject._id} onChange={(e) => { setModalLink(e.target.value); setModalError(''); }} />
                                    <button type="submit" className="primary" disabled={modalCountdown.expired || submittingId === activeProject._id}>{submittingId === activeProject._id ? 'Sending…' : activeProject.status === 'Revision Requested' ? 'Upload again' : 'Submit for review'}</button>
                                </div>
                            </label>
                            {modalCountdown.expired && <small className="countdown-expired-note">00:00:00 reached — contact admin to extend the deadline.</small>}
                        </form>
                    )}
                    <div className="payout-dialog-actions">
                        <button type="button" className="secondary" onClick={() => setSelectedProject(null)}>Close</button>
                        {activeProject.status !== 'Open' && (
                            <>
                                <button type="button" className="secondary" onClick={() => { const target = activeProject; setSelectedProject(null); setChatProject(target); }}>💬 Project chat</button>
                                {activeProject.createdBy?._id && <button type="button" className="secondary" onClick={() => { setChatPeerId(activeProject.createdBy._id); setSelectedProject(null); onNavigate('chat'); }}>💬 Personal chat</button>}
                            </>
                        )}
                        {activeProject.status === 'Open' && (
                            <button type="button" className="primary" disabled={modalCountdown.expired} onClick={() => claim(activeProject)}>
                                {modalCountdown.expired ? 'Deadline passed' : 'Accept project →'}
                            </button>
                        )}
                    </div>
                </section>
            </div>;
        })()}
        {chatProject && <ProjectChatModal project={chatProject} currentUser={user} onClose={() => setChatProject(null)} />}
    </>;
}

function AdminView({ onBusy, page, user, onUserUpdate, onNavigate }) {
    const [projects, setProjects] = useState([]); const [submissions, setSubmissions] = useState([]); const [clientReviews, setClientReviews] = useState([]); const [editors, setEditors] = useState([]); const [allUsers, setAllUsers] = useState([]); const [invites, setInvites] = useState([]); const [payments, setPayments] = useState([]); const [clientPayments, setClientPayments] = useState([]); const [dashboard, setDashboard] = useState(null); const [showForm, setShowForm] = useState(false); const [error, setError] = useState(''); const [accountNotice, setAccountNotice] = useState('');
    const [userRoleTab, setUserRoleTab] = useState('editor');
    const [paymentTab, setPaymentTab] = useState('clients');
    const [managingClientPaymentId, setManagingClientPaymentId] = useState(null);
    const [createUserModal, setCreateUserModal] = useState(null);
    const [userPageForm, setUserPageForm] = useState({
        mode: 'invite',
        role: 'editor',
        name: '',
        email: '',
        phone: '',
        roleType: 'Editor',
        assignedManager: '',
        password: '',
        generatedLink: '',
        emailSent: false,
        copied: false,
        error: '',
        submitting: false
    });
    const admins = allUsers.filter((item) => item.role === 'admin');
    const managers = [...allUsers.filter((item) => item.role === 'project_manager')].sort((a, b) => (a.name || '').localeCompare(b.name || '', undefined, { sensitivity: 'base' }));
    const clients = allUsers.filter((item) => item.role === 'client');
    const [managingAdminId, setManagingAdminId] = useState(null);
    const [assigningClientId, setAssigningClientId] = useState(null);
    const [editingManager, setEditingManager] = useState(null);
    const [revokingInviteId, setRevokingInviteId] = useState(null);
    const [payoutForm, setPayoutForm] = useState(null);
    const [payoutSubmitting, setPayoutSubmitting] = useState(false);
    const [screenshotPreview, setScreenshotPreview] = useState(null);
    const [payoutToDelete, setPayoutToDelete] = useState(null);
    const [payoutDeleting, setPayoutDeleting] = useState(false);
    const [selectedEditor, setSelectedEditor] = useState(null);
    const [chatProject, setChatProject] = useState(null);
    const [managingEditorId, setManagingEditorId] = useState(null);
    const [reworkTarget, setReworkTarget] = useState(null);
    const [reworkComment, setReworkComment] = useState('');
    const [reworkDeadline, setReworkDeadline] = useState('');
    const [reworkAudioBlob, setReworkAudioBlob] = useState(null);
    const [reworkAudioUrl, setReworkAudioUrl] = useState('');
    const [recording, setRecording] = useState(false);
    const [recordSeconds, setRecordSeconds] = useState(0);
    const [recordError, setRecordError] = useState('');
    const [reworkSubmitting, setReworkSubmitting] = useState(false);
    const recorderRef = useRef(null);
    const streamRef = useRef(null);
    const recordTimerRef = useRef(null);
    const audioChunksRef = useRef([]);
    const payoutScanIdRef = useRef(0);
    const [form, setForm] = useState({ name: '', clientName: '', footageLink: '', referenceLink: '', amount: '', description: '', deadline: '' });
    const [editingProjectId, setEditingProjectId] = useState(null);
    const [profile, setProfile] = useState({ name: user?.name || '', email: user?.email || '', phone: user?.phone || '' });
    const [profileStatus, setProfileStatus] = useState('');
    const [liveTime, setLiveTime] = useState(() => new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }));
    useEffect(() => {
        const clock = window.setInterval(() => setLiveTime(new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })), 1000);
        return () => window.clearInterval(clock);
    }, []);
    const failCountRef = useRef(0);
    const profileLoadedRef = useRef(false);
    const load = async (silent = false) => {
        try {
            const [p, s, cr, ed, usr, inv, pay, cpay, dash, me] = await Promise.all([
                api('/api/projects'),
                api('/api/submissions'),
                api('/api/admin/client-reviews'),
                api('/api/admin/editors'),
                api('/api/admin/users'),
                api('/api/admin/invites'),
                api('/api/admin/payments'),
                api('/api/admin/client-payments'),
                api('/api/admin/dashboard'),
                api('/api/me')
            ]);
            failCountRef.current = 0;
            setProjects(p);
            setSubmissions(s);
            setClientReviews(cr);
            setEditors(ed);
            setAllUsers(usr);
            setInvites(inv);
            setPayments(pay);
            setClientPayments(cpay);
            setDashboard(dash);
            if (me && !profileLoadedRef.current) {
                profileLoadedRef.current = true;
                setProfile({ name: me.name || '', email: me.email || '', phone: me.phone || '' });
            }
            setError('');
        }
        catch (e) {
            failCountRef.current += 1;
            if (!silent || failCountRef.current >= 2) {
                setError(e.message);
            }
        }
    };
    const loadRef = useRef(load);
    loadRef.current = load;
    useEffect(() => {
        const adminRefreshTimer = window.setInterval(() => loadRef.current(true), 5000);
        return () => window.clearInterval(adminRefreshTimer);
    }, []);
    useEffect(() => {
        setError('');
        loadRef.current(false);
    }, [page]);
    const createProject = async (event) => { event.preventDefault(); onBusy(true); try { await api('/api/projects', { method: 'POST', body: JSON.stringify({ ...form, amount: Number(form.amount) }) }); setShowForm(false); await load(); } catch (e) { setError(e.message); } finally { onBusy(false); } };
    const stopRecordingTracks = () => {
        if (recordTimerRef.current) {
            window.clearInterval(recordTimerRef.current);
            recordTimerRef.current = null;
        }
        if (streamRef.current) {
            streamRef.current.getTracks().forEach((track) => track.stop());
            streamRef.current = null;
        }
    };
    const clearRecordedVoice = () => {
        if (reworkAudioUrl) URL.revokeObjectURL(reworkAudioUrl);
        setReworkAudioUrl('');
        setReworkAudioBlob(null);
        setRecordSeconds(0);
    };
    const openReworkModal = (submission) => {
        stopRecordingTracks();
        clearRecordedVoice();
        setRecording(false);
        setRecordError('');
        setReworkComment('');
        setReworkDeadline(toLocalDateTimeInput(submission.project?.deadline));
        setReworkTarget(submission);
    };
    const closeReworkModal = () => {
        if (reworkSubmitting) return;
        if (recorderRef.current && recorderRef.current.state !== 'inactive') {
            recorderRef.current.onstop = null;
            recorderRef.current.stop();
        }
        recorderRef.current = null;
        stopRecordingTracks();
        clearRecordedVoice();
        setRecording(false);
        setRecordError('');
        setReworkTarget(null);
    };
    const startVoiceRecording = async () => {
        setRecordError('');
        if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
            setRecordError('Voice recording is not supported in this browser. Type your rework instructions below.');
            return;
        }
        try {
            clearRecordedVoice();
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            streamRef.current = stream;
            const mimeType = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : '';
            const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
            audioChunksRef.current = [];
            recorder.ondataavailable = (event) => {
                if (event.data?.size > 0) audioChunksRef.current.push(event.data);
            };
            recorder.onstop = () => {
                const finalType = recorder.mimeType || 'audio/webm';
                const blob = new Blob(audioChunksRef.current, { type: finalType });
                setReworkAudioBlob(blob);
                setReworkAudioUrl(URL.createObjectURL(blob));
                stopRecordingTracks();
                setRecording(false);
            };
            recorderRef.current = recorder;
            recorder.start();
            setRecordSeconds(0);
            setRecording(true);
            recordTimerRef.current = window.setInterval(() => setRecordSeconds((s) => s + 1), 1000);
        } catch {
            stopRecordingTracks();
            setRecordError('Microphone access denied. Allow mic permission or type your rework instructions below.');
        }
    };
    const stopVoiceRecording = () => {
        if (recorderRef.current && recorderRef.current.state !== 'inactive') {
            recorderRef.current.stop();
        } else {
            stopRecordingTracks();
            setRecording(false);
        }
    };
    const submitRework = async (event) => {
        event.preventDefault();
        if (!reworkTarget) return;
        if (!reworkComment.trim() && !reworkAudioBlob) {
            setRecordError('Record a voice message or enter rework instructions.');
            return;
        }
        setReworkSubmitting(true);
        setError('');
        setRecordError('');
        try {
            const body = new FormData();
            body.append('action', 'revision');
            if (reworkComment.trim()) body.append('comment', reworkComment.trim());
            if (reworkDeadline) body.append('deadline', new Date(reworkDeadline).toISOString());
            if (reworkAudioBlob) {
                const ext = reworkAudioBlob.type.includes('mp4') ? 'm4a' : reworkAudioBlob.type.includes('ogg') ? 'ogg' : 'webm';
                body.append('voiceNote', reworkAudioBlob, `rework-voice.${ext}`);
            }
            await api(`/api/submissions/${reworkTarget._id}/review`, { method: 'PATCH', body });
            setReworkSubmitting(false);
            closeReworkModal();
            await load();
        } catch (e) {
            setRecordError(e.message);
            setReworkSubmitting(false);
        }
    };
    const review = async (submission, action) => {
        if (action === 'revision') {
            openReworkModal(submission);
            return;
        }
        try { await api(`/api/submissions/${submission._id}/review`, { method: 'PATCH', body: JSON.stringify({ action }) }); await load(); }
        catch (e) { setError(e.message); }
    };
    const approveClient = async (submission) => { try { await api(`/api/projects/${submission.project._id}/client-approve`, { method: 'POST', body: '{}' }); await load(); } catch (e) { setError(e.message); } };
    const updateClientPaymentStatus = async (paymentItem, nextStatus) => {
        setManagingClientPaymentId(paymentItem._id);
        setError('');
        try {
            const updated = await api(`/api/admin/client-payments/${paymentItem._id}`, {
                method: 'PATCH',
                body: JSON.stringify({ status: nextStatus })
            });
            setClientPayments((current) => current.map((item) => item._id === updated._id ? updated : item));
            setAccountNotice(`Marked payment of ${money(updated.amount)} from ${updated.client?.name || 'Client'} as ${updated.status}.`);
        } catch (e) {
            setError(e.message);
        } finally {
            setManagingClientPaymentId(null);
        }
    };
    const goToCreateUser = (role = 'editor', mode = 'direct', prefillEmail = '') => {
        if (['editor', 'client', 'project_manager', 'admin'].includes(role)) {
            setUserRoleTab(role);
        }
        onNavigate('users');
        openCreateUserModal(role, mode);
        if (prefillEmail) {
            setCreateUserModal((prev) => prev ? { ...prev, email: prefillEmail } : prev);
        }
    };
    const copyPageInvite = async () => {
        if (!userPageForm.generatedLink) return;
        try {
            await navigator.clipboard.writeText(userPageForm.generatedLink);
            setUserPageForm((prev) => ({ ...prev, copied: true }));
        } catch {
            setUserPageForm((prev) => ({ ...prev, error: 'Copy failed — select and copy the link manually.' }));
        }
    };
    const submitUserPageForm = async (event) => {
        event.preventDefault();
        if (userPageForm.submitting) return;
        const targetRole = ROLE_OPTIONS.some((o) => o.value === userPageForm.role) ? userPageForm.role : 'editor';
        setUserPageForm((prev) => ({ ...prev, submitting: true, error: '', copied: false }));
        try {
            if (userPageForm.mode === 'invite') {
                const res = await api('/api/admin/invites', {
                    method: 'POST',
                    body: JSON.stringify({
                        ...(userPageForm.name.trim() ? { name: userPageForm.name.trim() } : {}),
                        email: userPageForm.email,
                        role: targetRole,
                        ...(targetRole === 'editor' ? { roleType: userPageForm.roleType } : {}),
                        ...(targetRole === 'client' && userPageForm.assignedManager ? { assignedManager: userPageForm.assignedManager } : {})
                    })
                });
                const link = res.inviteUrl || `${window.location.origin}/#/invite?token=${res.token}`;
                setUserPageForm((prev) => ({
                    ...prev,
                    submitting: false,
                    generatedLink: link,
                    emailSent: Boolean(res.emailSent),
                    emailError: res.emailError || '',
                    error: ''
                }));
                await load();
                return;
            }
            const payload = {
                role: targetRole,
                name: userPageForm.name,
                email: userPageForm.email,
                phone: userPageForm.phone,
                ...(targetRole === 'editor' ? { roleType: userPageForm.roleType } : {}),
                ...(targetRole === 'client' && userPageForm.assignedManager ? { assignedManager: userPageForm.assignedManager } : {}),
                ...(userPageForm.password ? { password: userPageForm.password } : {})
            };
            const created = await api('/api/admin/users', { method: 'POST', body: JSON.stringify(payload) });
            const emailNote = created.emailSent
                ? 'Welcome email with login link sent!'
                : created.emailError
                    ? `Welcome email could not be sent (${created.emailError}), but they can still sign in with Email OTP.`
                    : 'They can sign in immediately with Email OTP.';
            setAccountNotice(`${roleLabel(targetRole, targetRole === 'editor' ? userPageForm.roleType : undefined)} account created for ${created.name} (${created.email}). ${emailNote}`);
            setUserPageForm((prev) => ({ ...prev, name: '', email: '', phone: '', assignedManager: '', password: '', submitting: false, error: '' }));
            await load();
        } catch (e) {
            setUserPageForm((prev) => ({ ...prev, submitting: false, error: e.message }));
        }
    };
    const openCreateUserModal = (role = 'editor', mode = 'invite') => {
        setAccountNotice('');
        setCreateUserModal({
            mode,
            role,
            name: '',
            email: '',
            phone: '',
            roleType: 'Editor',
            assignedManager: '',
            monthlyVideoTarget: '',
            password: '',
            generatedLink: '',
            emailSent: false,
            copied: false,
            error: '',
            submitting: false
        });
    };
    const closeCreateUserModal = () => {
        if (createUserModal?.submitting) return;
        setCreateUserModal(null);
    };
    const copyGeneratedInvite = async () => {
        if (!createUserModal?.generatedLink) return;
        try {
            await navigator.clipboard.writeText(createUserModal.generatedLink);
            setCreateUserModal((prev) => prev ? { ...prev, copied: true } : prev);
        } catch {
            setCreateUserModal((prev) => prev ? { ...prev, error: 'Copy failed — select and copy the link manually.' } : prev);
        }
    };
    const submitCreateUser = async (event) => {
        event.preventDefault();
        if (!createUserModal || createUserModal.submitting) return;
        const targetRole = ROLE_OPTIONS.some((o) => o.value === createUserModal.role) ? createUserModal.role : 'editor';
        setCreateUserModal((prev) => prev ? { ...prev, submitting: true, error: '', copied: false } : prev);
        try {
            if (createUserModal.mode === 'invite') {
                const res = await api('/api/admin/invites', {
                    method: 'POST',
                    body: JSON.stringify({
                        ...(createUserModal.name.trim() ? { name: createUserModal.name.trim() } : {}),
                        email: createUserModal.email,
                        role: targetRole,
                        ...(targetRole === 'editor' ? { roleType: createUserModal.roleType } : {}),
                        ...(targetRole === 'client' && createUserModal.assignedManager ? { assignedManager: createUserModal.assignedManager } : {})
                    })
                });
                const link = res.inviteUrl || `${window.location.origin}/#/invite?token=${res.token}`;
                setCreateUserModal((prev) => prev ? {
                    ...prev,
                    submitting: false,
                    generatedLink: link,
                    emailSent: Boolean(res.emailSent),
                    emailError: res.emailError || '',
                    error: ''
                } : prev);
                await load();
                return;
            }
            const payload = {
                role: targetRole,
                name: createUserModal.name,
                email: createUserModal.email,
                phone: createUserModal.phone,
                ...(targetRole === 'editor' ? { roleType: createUserModal.roleType } : {}),
                ...(targetRole === 'client' && createUserModal.assignedManager ? { assignedManager: createUserModal.assignedManager } : {}),
                ...(targetRole === 'client' && createUserModal.monthlyVideoTarget !== '' ? { monthlyVideoTarget: Number(createUserModal.monthlyVideoTarget) || 0 } : {}),
                ...(createUserModal.password ? { password: createUserModal.password } : {})
            };
            const created = await api('/api/admin/users', { method: 'POST', body: JSON.stringify(payload) });
            setCreateUserModal(null);
            const emailNote = created.emailSent
                ? 'Welcome email with login link sent!'
                : created.emailError
                    ? `Welcome email failed (${created.emailError}), but they can still sign in with Email OTP.`
                    : 'They can sign in immediately with Email OTP.';
            setAccountNotice(`${roleLabel(targetRole, targetRole === 'editor' ? createUserModal.roleType : undefined)} account created for ${created.name} (${created.email}). ${emailNote}`);
            await load();
        } catch (e) {
            setCreateUserModal((prev) => prev ? { ...prev, submitting: false, error: e.message } : prev);
        }
    };
    const revokeInvite = async (inviteItem) => {
        if (!window.confirm(`Revoke invite for ${inviteItem.email}?`)) return;
        setRevokingInviteId(inviteItem._id);
        try {
            await api(`/api/admin/invites/${inviteItem._id}`, { method: 'DELETE', body: '{}' });
            setInvites((current) => current.filter((item) => item._id !== inviteItem._id));
        } catch (e) { setError(e.message); }
        finally { setRevokingInviteId(null); }
    };
    const manageAdmin = async (accountItem) => {
        const nextActive = !accountItem.active;
        const action = nextActive ? 'activate' : 'deactivate';
        if (!window.confirm(`${action[0].toUpperCase()}${action.slice(1)} ${accountItem.name}'s ${getRoleOption(accountItem.role).shortLabel} account?`)) return;
        setManagingAdminId(accountItem._id);
        try {
            const updated = await api(`/api/admin/users/${accountItem._id}`, { method: 'PATCH', body: JSON.stringify({ active: nextActive }) });
            setAllUsers((current) => current.map((item) => item._id === updated._id ? updated : item));
            if (updated.role === 'editor') {
                setEditors((current) => current.map((item) => item._id === updated._id ? updated : item));
            }
        } catch (e) { setError(e.message); }
        finally { setManagingAdminId(null); }
    };
    const assignManagerToClient = async (clientItem, managerId) => {
        setAssigningClientId(clientItem._id);
        setError('');
        try {
            const updated = await api(`/api/admin/users/${clientItem._id}`, {
                method: 'PATCH',
                body: JSON.stringify({ assignedManager: managerId || null })
            });
            setAllUsers((current) => current.map((item) => item._id === updated._id ? updated : item));
            const mgrName = updated.assignedManager?.name || 'Unassigned';
            setAccountNotice(managerId ? `Assigned manager ${mgrName} to client ${updated.name}.` : `Removed assigned manager from ${updated.name}.`);
            await load(true);
        } catch (e) { setError(e.message); }
        finally { setAssigningClientId(null); }
    };
    const saveEditedManager = async (event) => {
        event.preventDefault();
        if (!editingManager || editingManager.saving) return;
        setEditingManager((prev) => prev ? { ...prev, saving: true, error: '' } : prev);
        try {
            const updated = await api(`/api/admin/users/${editingManager.id}`, {
                method: 'PATCH',
                body: JSON.stringify({
                    name: editingManager.name,
                    email: editingManager.email,
                    phone: editingManager.phone
                })
            });
            setAllUsers((current) => current.map((item) => item._id === updated._id ? updated : item));
            setEditingManager(null);
            setAccountNotice(`Updated manager ${updated.name} (${updated.email}).`);
            await load(true);
        } catch (e) {
            setEditingManager((prev) => prev ? { ...prev, saving: false, error: e.message } : prev);
        }
    };
    const openPayoutForm = (editorId) => {
        payoutScanIdRef.current += 1;
        setPayoutForm({ editorId, amount: '', screenshot: null, previewUrl: '', dragActive: false, fileError: '', verifying: false, verified: false, upiTransactionId: '', detectedIds: [], detectedAmount: null, detectedAmounts: [] });
    };
    const closePayoutForm = () => {
        if (payoutSubmitting) return;
        payoutScanIdRef.current += 1;
        if (payoutForm?.previewUrl) URL.revokeObjectURL(payoutForm.previewUrl);
        setPayoutForm(null);
    };
    const setPayoutScreenshotFile = async (file) => {
        if (!file) return;
        if (!file.type.startsWith('image/')) {
            setPayoutForm((prev) => prev ? { ...prev, fileError: 'Invalid file — please choose an image (PNG, JPG, WEBP).', verified: false } : prev);
            return;
        }
        const scanId = ++payoutScanIdRef.current;
        const nextPreviewUrl = URL.createObjectURL(file);
        setPayoutForm((prev) => {
            if (!prev) {
                URL.revokeObjectURL(nextPreviewUrl);
                return prev;
            }
            if (prev.previewUrl) URL.revokeObjectURL(prev.previewUrl);
            return { ...prev, screenshot: file, previewUrl: nextPreviewUrl, dragActive: false, fileError: '', verifying: true, verified: false, upiTransactionId: '', detectedIds: [], detectedAmount: null, detectedAmounts: [] };
        });
        const check = await verifyUpiPaymentScreenshot(file);
        if (payoutScanIdRef.current !== scanId) return;
        setPayoutForm((prev) => {
            if (!prev) return prev;
            if (!check.valid) {
                return { ...prev, verifying: false, verified: false, upiTransactionId: '', detectedIds: [], detectedAmount: null, detectedAmounts: [], fileError: check.reason };
            }
            return {
                ...prev,
                verifying: false,
                verified: true,
                upiTransactionId: check.upiTransactionId,
                detectedIds: check.detectedIds,
                detectedAmount: check.detectedAmount,
                detectedAmounts: check.detectedAmounts,
                amount: prev.amount ? prev.amount : String(check.detectedAmount),
                fileError: ''
            };
        });
    };
    const clearPayoutScreenshotFile = () => {
        payoutScanIdRef.current += 1;
        setPayoutForm((prev) => {
            if (!prev) return prev;
            if (prev.previewUrl) URL.revokeObjectURL(prev.previewUrl);
            return { ...prev, screenshot: null, previewUrl: '', fileError: '', verifying: false, verified: false, upiTransactionId: '', detectedIds: [], detectedAmount: null, detectedAmounts: [] };
        });
    };
    const manageEditor = async (editor) => {
        const nextActive = !editor.active;
        const action = nextActive ? 'activate' : 'deactivate';
        if (!window.confirm(`${action[0].toUpperCase()}${action.slice(1)} ${editor.name}'s account?`)) return;
        setManagingEditorId(editor._id);
        try {
            const updated = await api(`/api/admin/editors/${editor._id}`, { method: 'PATCH', body: JSON.stringify({ active: nextActive }) });
            setEditors((current) => current.map((item) => item._id === updated._id ? updated : item));
            setSelectedEditor((current) => current?._id === updated._id ? updated : current);
        } catch (e) { setError(e.message); }
        finally { setManagingEditorId(null); }
    };
    const savePayout = async (event) => {
        event.preventDefault();
        if (!payoutForm?.screenshot) {
            setPayoutForm((prev) => prev ? { ...prev, fileError: 'Please attach a valid UPI payment screenshot.' } : prev);
            return;
        }
        if (payoutForm.verifying) return;
        if (!payoutForm.verified) {
            setPayoutForm((prev) => prev ? { ...prev, fileError: prev.fileError || 'Invalid payment screenshot — upload a UPI receipt with a 12-digit UPI transaction ID.' } : prev);
            return;
        }
        const enteredAmount = Number(payoutForm.amount);
        const amountMatches = Number.isFinite(enteredAmount) && enteredAmount > 0 && payoutForm.detectedAmounts?.some((amt) => Math.abs(amt - enteredAmount) < 0.01);
        if (!amountMatches) {
            setPayoutForm((prev) => prev ? { ...prev, fileError: `Amount mismatch — screenshot shows ${money(prev.detectedAmount)}, but you entered ${money(enteredAmount)}. Both amounts must be the same.` } : prev);
            return;
        }
        const txId = String(payoutForm.upiTransactionId || '').trim();
        if (!/^\d{12}$/.test(txId) || (payoutForm.detectedIds?.length && !payoutForm.detectedIds.includes(txId))) {
            setPayoutForm((prev) => prev ? { ...prev, fileError: 'Invalid UPI transaction ID — must match the 12-digit UPI transaction ID in the screenshot.' } : prev);
            return;
        }
        const body = new FormData();
        body.append('editorId', payoutForm.editorId);
        body.append('amount', payoutForm.amount);
        body.append('upiTransactionId', txId);
        body.append('screenshot', payoutForm.screenshot);
        setPayoutSubmitting(true);
        try {
            await api('/api/admin/payouts', { method: 'POST', body });
            if (payoutForm.previewUrl) URL.revokeObjectURL(payoutForm.previewUrl);
            setPayoutForm(null);
            await load();
        }
        catch (e) {
            setPayoutForm((prev) => prev ? { ...prev, fileError: e.message } : prev);
        }
        finally { setPayoutSubmitting(false); }
    };
    const deletePayoutScreenshot = async () => {
        if (!payoutToDelete) return;
        setPayoutDeleting(true);
        try {
            await api(`/api/admin/payouts/${payoutToDelete._id}/screenshot`, { method: 'DELETE' });
            setPayoutToDelete(null);
            await load();
        } catch (e) { setError(e.message); }
        finally { setPayoutDeleting(false); }
    };
    const saveProfile = async (event) => { event.preventDefault(); setProfileStatus('Saving…'); try { const updated = await api('/api/me', { method: 'PATCH', body: JSON.stringify(profile) }); const nextUser = { id: updated._id, name: updated.name, email: updated.email, phone: updated.phone || '', role: updated.role, allowedRoles: updated.allowedRoles || user?.allowedRoles || [updated.role] }; localStorage.setItem('frameflow_user', JSON.stringify(nextUser)); onUserUpdate(nextUser); setProfile({ name: updated.name || '', email: updated.email || '', phone: updated.phone || '' }); setProfileStatus('Admin details saved successfully.'); } catch (e) { setProfileStatus(e.message); } };
    const testNotifications = async () => { setProfileStatus('Sending test notification…'); try { const result = await api('/api/admin/notifications/test', { method: 'POST', body: '{}' }); setProfileStatus(`Test sent to ${result.email}${result.phone ? ` and ${result.phone}` : ''}.`); } catch (e) { setProfileStatus(e.message); } };
    const saveProject = async (event) => {
        event.preventEvent?.();
        event.preventDefault();
        onBusy(true);
        try {
            const payload = { ...form, amount: Number(form.amount), deadline: new Date(form.deadline).toISOString() };
            if (editingProjectId) await api(`/api/projects/${editingProjectId}`, { method: 'PATCH', body: JSON.stringify(payload) });
            else await api('/api/projects', { method: 'POST', body: JSON.stringify(payload) });
            setShowForm(false);
            setEditingProjectId(null);
            setForm({ name: '', clientName: '', footageLink: '', referenceLink: '', amount: '', description: '', deadline: '' });
            await load();
        } catch (e) { setError(e.message); }
        finally { onBusy(false); }
    };
    const editProject = (project) => {
        setEditingProjectId(project._id);
        setForm({
            name: project.name || '', clientName: project.clientName || '', footageLink: project.footageLink || '',
            referenceLink: project.referenceLink || '', amount: String(project.amount || ''), description: project.description || '',
            deadline: toLocalDateTimeInput(project.deadline)
        });
        setShowForm(true);
    };
    const deleteProject = async (project) => {
        if (!window.confirm(`Delete ${project.name}?`)) return;
        onBusy(true);
        try { await api(`/api/projects/${project._id}`, { method: 'DELETE', body: '{}' }); await load(); }
        catch (e) { setError(e.message); }
        finally { onBusy(false); }
    };

    const sortedEditors = [...editors].sort((a, b) => {
        if (Boolean(a.active) !== Boolean(b.active)) return a.active ? -1 : 1;
        return (a.name || '').localeCompare(b.name || '', undefined, { sensitivity: 'base' });
    });

    const openProjectForm = () => {
        setEditingProjectId(null);
        setForm({ name: '', clientName: '', footageLink: '', referenceLink: '', amount: '', description: '', deadline: '' });
        setShowForm(true);
        onNavigate('projects');
    };

    return <>
        {error && <div className="alert page-alert">{error}</div>}
        {accountNotice && <div className="login-notice page-alert admin-notice-banner" role="status"><span>✓ {accountNotice}</span><button type="button" className="notice-dismiss" aria-label="Dismiss notice" onClick={() => setAccountNotice('')}>×</button></div>}
        {page === 'dashboard' && <><Header title={`${getTimeGreeting()}, ${user?.name || 'Admin'}`} subtitle="A complete overview of month-wise projects, client payments, client reviews, and team activity." action={<div className="dashboard-actions"><span className="live-clock">◷ {liveTime}</span><button type="button" className="secondary" onClick={() => goToCreateUser('client', 'direct')}>+ Create user</button><button type="button" className="primary" onClick={() => openProjectForm()}>+ New project</button></div>} />
            <MonthlyDashboardPanel role="admin" />
            <div className="dashboard-live-grid">
                <section className="live-panel"><div className="live-panel-head"><div><p className="eyebrow">CLIENT PAYMENTS</p><h2>Recent payments from clients</h2></div><button type="button" className="secondary compact" onClick={() => onNavigate('payments')}>All payments →</button></div>
                    {clientPayments.length === 0 ? (
                        <div className="live-timeline"><div className="timeline-item"><span className="timeline-icon">₹</span><div><strong>No client payments yet</strong><p>Payments made by clients will appear here with transaction details.</p></div></div></div>
                    ) : (
                        <div className="live-timeline">{clientPayments.slice(0, 5).map((cp) => (
                            <div className="timeline-item" key={cp._id}>
                                <span className="timeline-icon">₹</span>
                                <div>
                                    <strong>{cp.client?.name || 'Client'} · {money(cp.amount)}</strong>
                                    <p>{cp.project?.name || 'General payment'}{cp.transactionId ? ` · Tx: ${cp.transactionId}` : ''} · {cp.status} · {new Date(cp.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</p>
                                </div>
                                <small>{cp.screenshotUrl ? <button type="button" className="secondary compact" onClick={() => setScreenshotPreview({ url: cp.screenshotUrl, editorName: cp.client?.name || 'Client', amount: cp.amount })}>Receipt</button> : cp.paymentMethod || 'Paid'}</small>
                            </div>
                        ))}</div>
                    )}
                </section>
                <section className="live-panel"><div className="live-panel-head"><div><p className="eyebrow">LIVE WORKSPACE</p><h2>Client reviews &amp; activity</h2></div><span className="live-indicator"><i></i> Live</span></div><div className="live-timeline">
                    <div className="timeline-item"><span className="timeline-icon">◆</span><div><strong>Open projects</strong><p>{projects.filter((project) => project.status === 'Open').length} project(s) ready for editors</p></div><small>{projects.filter((project) => project.status === 'Open').length}</small></div>
                    <div className="timeline-item"><span className="timeline-icon">★</span><div><strong>Client video reviews</strong><p>{clientReviews.length} review(s) received from clients</p></div><small>{clientReviews.length}</small></div>
                </div></section>
            </div>
        </>}
        {page === 'projects' && <><Header title="Projects" subtitle="Create, edit and track every assignment." action={<button className="primary" onClick={() => { setEditingProjectId(null); setForm({ name: '', clientName: '', footageLink: '', referenceLink: '', amount: '', description: '', deadline: '' }); setShowForm(true); }}>+ New project</button>} />{showForm && <form className="project-form" onSubmit={saveProject}><div className="form-title"><h2>{editingProjectId ? 'Edit project' : 'Create project'}</h2><button type="button" onClick={() => { setShowForm(false); setEditingProjectId(null); }}>×</button></div><div className="form-grid">
            {[['name', 'Project name'], ['clientName', 'Client name'], ['footageLink', 'Footage link'], ['referenceLink', 'Reference link'], ['amount', 'Quoted amount']].map(([key, label]) => <label key={key}>{label}<input required={key !== 'referenceLink'} type={key === 'amount' ? 'number' : 'text'} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} /></label>)}
            <label>Deadline (Date &amp; Time)<DeadlineDateTimePicker required value={form.deadline} onChange={(val) => setForm({ ...form, deadline: val })} /></label>
            <label className="wide">Description<textarea required value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></label>
        </div><button className="primary">Publish project</button></form>}<div className="table-card"><table><thead><tr><th>Project</th><th>Client</th><th>Amount</th><th>Status</th><th>Deadline</th><th>Actions</th></tr></thead><tbody>{projects.map((project) => <tr key={project._id}><td><strong>{project.name}</strong><small>{project.assignedEditor?.name || 'Not assigned'}</small></td><td>{project.clientName}{project.assignedManager?.name && <small>Mgr: {project.assignedManager.name}</small>}</td><td>{money(project.amount)}</td><td><span className={`status ${statusClass(project.status)}`}>{statusLabel(project.status)}</span></td><td>{formatDeadline(project.deadline)}</td>
            <td><div className="table-actions">{project.assignedEditor && <button type="button" className="secondary compact action-chat" onClick={() => setChatProject(project)}>💬 Chat</button>}<button type="button" className="secondary compact action-edit" onClick={() => editProject(project)}>✎ Edit</button><button type="button" className="secondary compact action-delete" title="Delete project" onClick={() => deleteProject(project)}>🗑 Delete</button></div></td></tr>)}</tbody></table></div></>}
        {page === 'review' && <><Header title="Review queue" subtitle="Client ratings and feedback (goods &amp; bads) about your editors on delivered videos." />{clientReviews.length === 0 ? (
            <div className="empty wallet-empty-card">
                <strong>No client editor reviews received yet</strong>
                <p>When a client reviews an editor from their Review queue, their rating, goods, and bads will appear here.</p>
            </div>
        ) : (
            <div className="project-grid">{clientReviews.map((item) => (
                <article className="review-card" key={item._id}>
                    <div className="card-head">
                        <span className="status completed">{item.clientReviewRating ? `${'★'.repeat(item.clientReviewRating)}${'☆'.repeat(5 - item.clientReviewRating)} (${item.clientReviewRating}/5)` : 'Editor Review'}</span>
                        <strong>{money(item.amount)}</strong>
                    </div>
                    <p className="client-name">{item.createdBy?.name || item.clientName || 'Client'}</p>
                    <h3>{item.name || 'Untitled project'}</h3>
                    <div className="review-meta">
                        <span>Editor: <strong>{item.assignedEditor?.name || 'Unassigned'}</strong>{item.assignedManager?.name ? ` · Mgr: ${item.assignedManager.name}` : ''}</span>
                        <small>Reviewed {formatDeadline(item.clientReviewedAt || item.updatedAt)}</small>
                    </div>
                    {(item.clientEditorGoods || item.clientEditorBads) ? (
                        <div className="review-feedback-grid">
                            {item.clientEditorGoods && (
                                <div className="review-feedback-pill is-goods">
                                    <strong>👍 Editor&apos;s Goods</strong>
                                    <p>{item.clientEditorGoods}</p>
                                </div>
                            )}
                            {item.clientEditorBads && (
                                <div className="review-feedback-pill is-bads">
                                    <strong>👎 Editor&apos;s Bads</strong>
                                    <p>{item.clientEditorBads}</p>
                                </div>
                            )}
                        </div>
                    ) : null}
                    {(item.clientReviewComment || (!item.clientEditorGoods && !item.clientEditorBads)) && (
                        <div className="revision-note client-review-quote">
                            <strong>Client notes:</strong> {item.clientReviewComment || 'Rated without written notes.'}
                        </div>
                    )}
                    {item.videoLink && <a className="video-link" href={item.videoLink} target="_blank" rel="noreferrer">Watch delivered video ↗</a>}
                </article>
            ))}</div>
        )}</>}
        {page === 'users' && <>
            <Header
                title="Users"
                subtitle="Select Editors, Clients, Managers, or Admins below, or click + Create user to add a new account."
                action={<button type="button" className="primary" onClick={() => openCreateUserModal(userRoleTab, 'direct')}>+ Create user ({userRoleTab === 'editor' ? 'Editor' : userRoleTab === 'client' ? 'Client' : userRoleTab === 'project_manager' ? 'Manager' : 'Admin'})</button>}
            />
            <div className="status-filter" role="tablist" aria-label="User category">
                {[
                    ['editor', 'Editors', sortedEditors.length],
                    ['client', 'Clients', clients.length],
                    ['project_manager', 'Managers', managers.length],
                    ['admin', 'Admins', admins.length]
                ].map(([key, label, count]) => (
                    <button key={key} type="button" className={userRoleTab === key ? 'active' : ''} aria-selected={userRoleTab === key} onClick={() => setUserRoleTab(key)}>
                        <span>{label}</span>
                        <b>{count}</b>
                    </button>
                ))}
            </div>
            {userRoleTab === 'editor' && (
                sortedEditors.length === 0 ? (
                    <div className="empty wallet-empty-card">
                        <strong>No editors created yet</strong>
                        <p>Click "+ Create user" above to add a new Editor.</p>
                    </div>
                ) : (
                    <div className="editor-grid">{sortedEditors.map((editor) => {
                        const editorProjects = projects.filter((project) => project.assignedEditor && String(project.assignedEditor._id || project.assignedEditor) === String(editor._id));
                        const activeProjects = editorProjects.filter((project) => project.status !== 'Completed');
                        const completedCount = editorProjects.filter((project) => project.status === 'Completed').length;
                        return <article className={`editor-profile-card ${activeProjects.length > 0 ? 'working-now' : ''} ${editor.active ? 'is-active' : 'is-inactive'}`} key={editor._id}>
                            <div className="editor-card-head">
                                <div className="editor-card-identity">
                                    <div className="avatar editor-card-avatar">{editor.name?.charAt(0)?.toUpperCase() || 'E'}</div>
                                    <div className="editor-card-meta">
                                        <h3>{editor.name}</h3>
                                        <p>{editor.roleType || 'Editor'} · {editor.email}</p>
                                    </div>
                                </div>
                                <span className={`editor-status ${editor.active ? 'active' : 'inactive'}`}>
                                    <i></i> {activeProjects.length > 0 ? 'Working' : editor.active ? 'Active' : 'Inactive'}
                                </span>
                            </div>
                            <div className="editor-project-info">
                                <div>
                                    <span>Current project</span>
                                    <strong>{activeProjects[0]?.name || 'No active project'}</strong>
                                </div>
                                <em className="editor-completed-pill">{completedCount} completed</em>
                            </div>
                            <div className="editor-card-actions">
                                <button type="button" className="secondary compact" aria-label={`View ${editor.name}'s profile`} onClick={() => setSelectedEditor(editor)}>View profile</button>
                                <button type="button" className="secondary compact" aria-label={`${editor.active ? 'Deactivate' : 'Activate'} ${editor.name}`} disabled={managingEditorId === editor._id} onClick={() => manageEditor(editor)}>{managingEditorId === editor._id ? 'Saving…' : editor.active ? 'Deactivate' : 'Activate'}</button>
                            </div>
                        </article>;
                    })}</div>
                )
            )}
            {userRoleTab === 'client' && (
                clients.length === 0 ? (
                    <div className="empty wallet-empty-card">
                        <strong>No clients created yet</strong>
                        <p>Click "+ Create user (Client)" above to enter a new Client and assign a manager.</p>
                    </div>
                ) : (
                    <div className="editor-grid">
                        {clients.map((clientItem) => {
                            const currentManagerId = clientItem.assignedManager?._id || clientItem.assignedManager || '';
                            const clientProjectsCount = projects.filter((p) => String(p.createdBy) === String(clientItem._id)).length;
                            return (
                                <article className={`editor-profile-card ${clientItem.active ? 'is-active' : 'is-inactive'}`} key={clientItem._id}>
                                    <div className="editor-card-head">
                                        <div className="editor-card-identity">
                                            <div className="avatar editor-card-avatar">{clientItem.name?.charAt(0)?.toUpperCase() || 'C'}</div>
                                            <div className="editor-card-meta">
                                                <h3>{clientItem.name}</h3>
                                                <p>Client · {clientItem.email}</p>
                                            </div>
                                        </div>
                                        <span className={`editor-status ${clientItem.active ? 'active' : 'inactive'}`}>
                                            <i></i> {clientItem.active ? 'Active' : 'Inactive'}
                                        </span>
                                    </div>
                                    <div className="client-manager-box">
                                        <label>
                                            <span>Assigned manager</span>
                                            <select
                                                className="manager-assign-select"
                                                value={currentManagerId}
                                                disabled={assigningClientId === clientItem._id}
                                                onChange={(e) => assignManagerToClient(clientItem, e.target.value)}
                                            >
                                                <option value="">Unassigned</option>
                                                {managers.map((mgr) => (
                                                    <option key={mgr._id} value={mgr._id}>{mgr.name}{mgr.active ? '' : ' (Inactive)'}</option>
                                                ))}
                                            </select>
                                        </label>
                                        <small>{clientProjectsCount} project(s) · {clientItem.phone || 'No phone'}</small>
                                    </div>
                                    <div className="editor-card-actions">
                                        <button type="button" className="secondary compact" disabled={managingAdminId === clientItem._id} onClick={() => manageAdmin(clientItem)}>
                                            {managingAdminId === clientItem._id ? 'Saving…' : clientItem.active ? 'Deactivate' : 'Activate'}
                                        </button>
                                    </div>
                                </article>
                            );
                        })}
                    </div>
                )
            )}
            {userRoleTab === 'project_manager' && (
                managers.length === 0 ? (
                    <div className="empty wallet-empty-card">
                        <strong>No managers added yet</strong>
                        <p>Click "+ Create user (Manager)" above to add a Project Manager to the list.</p>
                    </div>
                ) : (
                    <div className="editor-grid">
                        {managers.map((mgr) => {
                            const assignedClients = clients.filter((c) => String(c.assignedManager?._id || c.assignedManager) === String(mgr._id));
                            return (
                                <article className={`editor-profile-card ${mgr.active ? 'is-active' : 'is-inactive'}`} key={mgr._id}>
                                    <div className="editor-card-head">
                                        <div className="editor-card-identity">
                                            <div className="avatar editor-card-avatar">{mgr.name?.charAt(0)?.toUpperCase() || 'M'}</div>
                                            <div className="editor-card-meta">
                                                <h3>{mgr.name}</h3>
                                                <p>Manager · {mgr.email}</p>
                                            </div>
                                        </div>
                                        <span className={`editor-status ${mgr.active ? 'active' : 'inactive'}`}>
                                            <i></i> {mgr.active ? 'Active' : 'Inactive'}
                                        </span>
                                    </div>
                                    <div className="editor-project-info">
                                        <div>
                                            <span>Assigned clients</span>
                                            <strong>{assignedClients.length > 0 ? assignedClients.map((c) => c.name).join(', ') : 'No clients assigned'}</strong>
                                        </div>
                                        <em className="editor-completed-pill">{assignedClients.length} client{assignedClients.length === 1 ? '' : 's'}</em>
                                    </div>
                                    <div className="editor-card-actions">
                                        <button type="button" className="secondary compact" onClick={() => setEditingManager({ id: mgr._id, name: mgr.name || '', email: mgr.email || '', phone: mgr.phone || '', saving: false, error: '' })}>✎ Edit details</button>
                                        <button type="button" className="secondary compact" disabled={managingAdminId === mgr._id} onClick={() => manageAdmin(mgr)}>
                                            {managingAdminId === mgr._id ? 'Saving…' : mgr.active ? 'Deactivate' : 'Activate'}
                                        </button>
                                    </div>
                                </article>
                            );
                        })}
                    </div>
                )
            )}
            {userRoleTab === 'admin' && (
                admins.length === 0 ? (
                    <div className="empty wallet-empty-card">
                        <strong>No admins added yet</strong>
                        <p>Click "+ Create user (Admin)" above to add a new Admin account.</p>
                    </div>
                ) : (
                    <div className="editor-grid">
                        {admins.map((adminItem) => {
                            const isSelf = String(adminItem._id) === String(user?.id || user?._id);
                            return (
                                <article className={`editor-profile-card ${adminItem.active ? 'is-active' : 'is-inactive'}`} key={adminItem._id}>
                                    <div className="editor-card-head">
                                        <div className="editor-card-identity">
                                            <div className="avatar editor-card-avatar">{adminItem.name?.charAt(0)?.toUpperCase() || 'A'}</div>
                                            <div className="editor-card-meta">
                                                <h3>{adminItem.name} {isSelf && <small className="self-badge">(You)</small>}</h3>
                                                <p>Admin · {adminItem.email}</p>
                                            </div>
                                        </div>
                                        <span className={`editor-status ${adminItem.active ? 'active' : 'inactive'}`}>
                                            <i></i> {adminItem.active ? 'Active' : 'Inactive'}
                                        </span>
                                    </div>
                                    <div className="editor-project-info">
                                        <div>
                                            <span>Phone / WhatsApp</span>
                                            <strong>{adminItem.phone || 'Not set'}</strong>
                                        </div>
                                        {!isSelf && (
                                            <button type="button" className="secondary compact" disabled={managingAdminId === adminItem._id} onClick={() => manageAdmin(adminItem)}>
                                                {managingAdminId === adminItem._id ? 'Saving…' : adminItem.active ? 'Deactivate' : 'Activate'}
                                            </button>
                                        )}
                                    </div>
                                </article>
                            );
                        })}
                    </div>
                )
            )}
            <section className="admin-accounts-panel">
                <div className="admin-accounts-head">
                    <div>
                        <p className="eyebrow">PENDING INVITATIONS</p>
                        <h2>Active invite links ({invites.length})</h2>
                    </div>
                    <button type="button" className="secondary compact" onClick={() => openCreateUserModal(userRoleTab, 'invite')}>+ Invite link</button>
                </div>
                {invites.length === 0 ? (
                    <div className="empty">No pending invite links yet.</div>
                ) : (
                    <div className="editor-grid">
                        {invites.map((inv) => (
                            <article className="editor-profile-card" key={inv._id}>
                                <div className="editor-card-head">
                                    <div className="editor-card-identity">
                                        <div className="avatar editor-card-avatar">{inv.email?.charAt(0)?.toUpperCase() || 'U'}</div>
                                        <div className="editor-card-meta">
                                            <h3>{inv.email}</h3>
                                            <p>{roleLabel(inv.role, inv.roleType)} invite · Expires {new Date(inv.expiresAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</p>
                                        </div>
                                    </div>
                                    <span className="editor-status active"><i></i> Pending</span>
                                </div>
                                <div className="editor-card-actions">
                                    <button type="button" className="secondary compact" onClick={() => goToCreateUser(inv.role, 'invite', inv.email)}>Regenerate link</button>
                                    <button type="button" className="secondary compact payout-delete" disabled={revokingInviteId === inv._id} onClick={() => revokeInvite(inv)}>
                                        {revokingInviteId === inv._id ? 'Revoking…' : 'Revoke'}
                                    </button>
                                </div>
                            </article>
                        ))}
                    </div>
                )}
            </section>
        </>}
        {page === 'payments' && <>
            <Header title="Payments" subtitle="Track incoming payments from clients and manage editor payouts." />
            <div className="status-filter" role="tablist" aria-label="Payment views">
                <button type="button" className={paymentTab === 'clients' ? 'active' : ''} onClick={() => setPaymentTab('clients')}><span>Client payments</span><b>{clientPayments.length}</b></button>
                <button type="button" className={paymentTab === 'editors' ? 'active' : ''} onClick={() => setPaymentTab('editors')}><span>Editor payouts</span><b>{payments.length}</b></button>
            </div>
            {paymentTab === 'clients' ? (
                <div className="table-card">
                    <table>
                        <thead><tr><th>Client</th><th>Project</th><th>Amount</th><th>Transaction &amp; Note</th><th>Date</th><th>Status</th><th>Receipt</th><th>Actions</th></tr></thead>
                        <tbody>
                            {clientPayments.length === 0 ? (
                                <tr><td colSpan="8" className="table-empty-cell">No client payments recorded yet. Payments submitted from a Client account appear here automatically.</td></tr>
                            ) : clientPayments.map((cp) => (
                                <tr key={cp._id}>
                                    <td><strong>{cp.client?.name || 'Client'}</strong><small>{cp.client?.email}{cp.client?.assignedManager?.name ? ` · Mgr: ${cp.client.assignedManager.name}` : ''}</small></td>
                                    <td>{cp.project?.name || 'General payment'}</td>
                                    <td><strong>{money(cp.amount)}</strong></td>
                                    <td>{cp.transactionId || cp.paymentMethod || 'UPI / Bank'}{cp.note && <small>{cp.note}</small>}</td>
                                    <td>{new Date(cp.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}</td>
                                    <td><span className={`status ${cp.status === 'Paid' ? 'completed' : cp.status === 'Rejected' ? 'revision-requested' : 'submitted'}`}>{cp.status}</span></td>
                                    <td>{cp.screenshotUrl ? <button type="button" className="secondary compact" onClick={() => setScreenshotPreview({ url: cp.screenshotUrl, editorName: cp.client?.name || 'Client', amount: cp.amount })}>View screenshot</button> : <small className="payout-empty">No image</small>}</td>
                                    <td>
                                        <div className="table-actions">
                                            {cp.status !== 'Paid' && (
                                                <button type="button" className="secondary compact" disabled={managingClientPaymentId === cp._id} onClick={() => updateClientPaymentStatus(cp, 'Paid')}>
                                                    {managingClientPaymentId === cp._id ? 'Saving…' : 'Mark Paid'}
                                                </button>
                                            )}
                                            {cp.status !== 'Rejected' && (
                                                <button type="button" className="secondary compact payout-delete" disabled={managingClientPaymentId === cp._id} onClick={() => updateClientPaymentStatus(cp, 'Rejected')}>
                                                    Reject
                                                </button>
                                            )}
                                        </div>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            ) : (
                <div className="table-card"><table><thead><tr><th>Editor</th><th>Wallet balance</th><th>Payout history</th><th>Action</th></tr></thead><tbody>{payments.map((item) => <tr key={item.editor._id}><td><strong>{item.editor.name}</strong><small>{item.editor.email}</small></td><td>{money(item.balance)}</td><td><div className="payout-history">{item.payouts?.length ? item.payouts.map((payout) => <div className="payout-entry" key={payout._id}><div><strong>{money(payout.amount)}</strong><small>{new Date(payout.createdAt).toLocaleDateString()} · {payout.status}{payout.upiTransactionId ? ` · UPI ${payout.upiTransactionId}` : ''}</small></div>{payout.screenshotUrl ? <div className="payout-entry-actions"><button type="button" className="secondary compact" onClick={() => setScreenshotPreview({ url: payout.screenshotUrl, editorName: item.editor.name, amount: payout.amount })}>View screenshot</button><button type="button" className="secondary compact payout-delete" onClick={() => setPayoutToDelete(payout)}>Delete screenshot</button></div> : <small className="payout-removed">Screenshot deleted</small>}</div>) : <small className="payout-empty">No payout screenshots yet.</small>}</div></td><td><button className="secondary" onClick={() => openPayoutForm(item.editor._id)}>Upload payout screenshot</button></td></tr>)}</tbody></table></div>
            )}
        </>}
        {page === 'settings' && <><Header title="Admin details" subtitle="Manage email, WhatsApp notification details, and admin access." action={<button type="button" className="primary" onClick={() => goToCreateUser('admin', 'invite')}>+ Create admin</button>} /><div className="settings-grid"><form className="settings-card" onSubmit={saveProfile}><div className="settings-heading"><div className="avatar large">{profile.name?.charAt(0) || 'A'}</div><div><p className="eyebrow">ACCOUNT INFORMATION</p><h2>Notification contact</h2></div></div><label>Admin name<input required value={profile.name} onChange={(e) => setProfile({ ...profile, name: e.target.value })} /></label><label>Admin email<input required type="email" value={profile.email} onChange={(e) => setProfile({ ...profile, email: e.target.value })} /></label><label>WhatsApp number<input required type="tel" value={profile.phone} onChange={(e) => setProfile({ ...profile, phone: e.target.value })} placeholder="919876543210" /></label>{profileStatus && <div className="settings-status">{profileStatus}</div>}<div className="settings-actions"><button className="primary" type="submit">Save admin details</button><button className="secondary" type="button" onClick={testNotifications}>Send test message</button></div></form><aside className="notification-card"><p className="eyebrow">NOTIFICATION STATUS</p><h2>Delivery channels</h2><div className="channel-row"><span>✉</span><div><strong>Email</strong><small>{profile.email}</small></div></div><div className="channel-row"><span>◉</span><div><strong>WhatsApp</strong><small>{profile.phone}</small></div></div></aside></div>
            <section className="admin-accounts-panel">
                <div className="admin-accounts-head">
                    <div>
                        <p className="eyebrow">PENDING INVITATIONS</p>
                        <h2>Active invite links ({invites.length})</h2>
                    </div>
                    <button type="button" className="secondary compact" onClick={() => openCreateUserModal('editor', 'invite')}>+ Generate invite</button>
                </div>
                {invites.length === 0 ? (
                    <div className="empty">No pending invite links. Click "+ Generate invite" to invite a new Admin or Editor.</div>
                ) : (
                    <div className="editor-grid">
                        {invites.map((inv) => (
                            <article className="editor-profile-card" key={inv._id}>
                                <div className="editor-card-head">
                                    <div className="editor-card-identity">
                                        <div className="avatar editor-card-avatar">{inv.email?.charAt(0)?.toUpperCase() || 'U'}</div>
                                        <div className="editor-card-meta">
                                            <h3>{inv.email}</h3>
                                            <p>{roleLabel(inv.role, inv.roleType)} invite · Expires {new Date(inv.expiresAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</p>
                                        </div>
                                    </div>
                                    <span className="editor-status active"><i></i> Pending</span>
                                </div>
                                <div className="editor-card-actions">
                                    <button type="button" className="secondary compact" onClick={() => openCreateUserModal(inv.role, 'invite')}>New link</button>
                                    <button type="button" className="secondary compact payout-delete" disabled={revokingInviteId === inv._id} onClick={() => revokeInvite(inv)}>
                                        {revokingInviteId === inv._id ? 'Revoking…' : 'Revoke'}
                                    </button>
                                </div>
                            </article>
                        ))}
                    </div>
                )}
            </section>
            <section className="admin-accounts-panel">
                <div className="admin-accounts-head">
                    <div>
                        <p className="eyebrow">WORKSPACE ACCESS</p>
                        <h2>All login accounts ({allUsers.length})</h2>
                    </div>
                    <button type="button" className="secondary compact" onClick={() => openCreateUserModal('project_manager', 'direct')}>+ Add user</button>
                </div>
                <div className="editor-grid">
                    {allUsers.map((accountItem) => {
                        const isSelf = String(accountItem._id) === String(user?.id || user?._id);
                        return (
                            <article className={`editor-profile-card ${accountItem.active ? 'is-active' : 'is-inactive'}`} key={accountItem._id}>
                                <div className="editor-card-head">
                                    <div className="editor-card-identity">
                                        <div className="avatar editor-card-avatar">{accountItem.name?.charAt(0)?.toUpperCase() || 'U'}</div>
                                        <div className="editor-card-meta">
                                            <h3>{accountItem.name} {isSelf && <small className="self-badge">(You)</small>}</h3>
                                            <p>{roleLabel(accountItem.role, accountItem.roleType)} · {accountItem.email}</p>
                                        </div>
                                    </div>
                                    <span className={`editor-status ${accountItem.active ? 'active' : 'inactive'}`}>
                                        <i></i> {accountItem.active ? 'Active' : 'Inactive'}
                                    </span>
                                </div>
                                <div className="editor-project-info">
                                    <div>
                                        <span>Phone / WhatsApp</span>
                                        <strong>{accountItem.phone || 'Not set'}</strong>
                                    </div>
                                    {!isSelf && (
                                        <button type="button" className="secondary compact" disabled={managingAdminId === accountItem._id} onClick={() => manageAdmin(accountItem)}>
                                            {managingAdminId === accountItem._id ? 'Saving…' : accountItem.active ? 'Deactivate' : 'Activate'}
                                        </button>
                                    )}
                                </div>
                            </article>
                        );
                    })}
                </div>
            </section>
        </>}
        {payoutForm && (() => {
            const enteredAmt = Number(payoutForm.amount);
            const hasAmountMismatch = payoutForm.verified && payoutForm.amount !== '' && (!Number.isFinite(enteredAmt) || !payoutForm.detectedAmounts?.some((amt) => Math.abs(amt - enteredAmt) < 0.01));
            const canSavePayout = !payoutSubmitting && !payoutForm.verifying && payoutForm.verified && !hasAmountMismatch && Number.isFinite(enteredAmt) && enteredAmt > 0;
            return <div className="payout-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) closePayoutForm(); }}>
            <section className="payout-dialog" role="dialog" aria-modal="true" aria-labelledby="payout-title">
                <div className="payout-dialog-heading"><div><p className="eyebrow">PAYMENT RECORD</p><h2 id="payout-title">Record payout</h2></div><button type="button" className="payout-close" aria-label="Close payout form" disabled={payoutSubmitting} onClick={closePayoutForm}>×</button></div>
                <form onSubmit={savePayout}>
                    <label className="payout-field">Amount paid<div className="payout-amount-field"><span>₹</span><input type="number" min="1" step="0.01" required autoFocus value={payoutForm.amount} onChange={(event) => setPayoutForm({ ...payoutForm, amount: event.target.value, fileError: '' })} placeholder="0.00" /></div></label>
                    <div className="payout-field">
                        <span>Payment screenshot</span>
                        {!payoutForm.screenshot ? (
                            <label
                                className={`upload-dropzone ${payoutForm.dragActive ? 'is-dragging' : ''}`}
                                onDragOver={(e) => { e.preventDefault(); setPayoutForm((prev) => prev ? { ...prev, dragActive: true } : prev); }}
                                onDragLeave={() => setPayoutForm((prev) => prev ? { ...prev, dragActive: false } : prev)}
                                onDrop={(e) => { e.preventDefault(); setPayoutScreenshotFile(e.dataTransfer.files?.[0]); }}
                            >
                                <input className="sr-only-file" type="file" accept="image/*" onChange={(event) => setPayoutScreenshotFile(event.target.files?.[0])} />
                                <span className="upload-dropzone-icon" aria-hidden="true">↑</span>
                                <strong>Click to upload screenshot</strong>
                                <small>or drag &amp; drop PNG, JPG, WEBP</small>
                            </label>
                        ) : (
                            <div className={`upload-preview-card ${payoutForm.verified && !hasAmountMismatch ? 'is-valid' : (payoutForm.fileError || hasAmountMismatch) ? 'is-invalid' : ''}`}>
                                <img src={payoutForm.previewUrl} alt="Selected payout screenshot" />
                                <div className="upload-preview-meta">
                                    <strong>{payoutForm.screenshot.name}</strong>
                                    <small>{payoutForm.verifying ? 'Scanning UPI ID & amount…' : hasAmountMismatch ? '✕ Amount mismatch with screenshot' : payoutForm.verified ? '✓ Valid UPI payment screenshot' : '✕ Invalid payment screenshot'}</small>
                                    <div className="upload-preview-actions">
                                        <label className="secondary compact upload-change-btn">
                                            Change
                                            <input className="sr-only-file" type="file" accept="image/*" onChange={(event) => setPayoutScreenshotFile(event.target.files?.[0])} />
                                        </label>
                                        <button type="button" className="secondary compact payout-delete" onClick={clearPayoutScreenshotFile}>Remove</button>
                                    </div>
                                </div>
                            </div>
                        )}
                        {payoutForm.verifying && <div className="upi-status-pill is-scanning">Scanning screenshot for UPI transaction ID &amp; amount…</div>}
                        {payoutForm.verified && !hasAmountMismatch && <div className="upi-status-pill is-verified">✓ Verified UPI receipt · Amount: {money(payoutForm.detectedAmount)} · ID: {payoutForm.upiTransactionId}</div>}
                        {hasAmountMismatch && <div className="upi-status-pill is-invalid">Invalid: Screenshot shows {money(payoutForm.detectedAmount)}, but site amount is {money(enteredAmt)}. Both must match.</div>}
                        {!hasAmountMismatch && payoutForm.fileError && <div className="upi-status-pill is-invalid">{payoutForm.fileError}</div>}
                    </div>
                    <label className="payout-field">UPI transaction ID
                        <input
                            className="upi-id-input"
                            inputMode="numeric"
                            pattern="[0-9]{12}"
                            maxLength={12}
                            required
                            placeholder="12-digit UPI transaction ID (auto-filled)"
                            value={payoutForm.upiTransactionId}
                            onChange={(e) => setPayoutForm({ ...payoutForm, upiTransactionId: e.target.value.replace(/\D/g, '').slice(0, 12) })}
                        />
                        <small>Auto-extracted from the UPI payment screenshot (e.g. 671038539073).</small>
                    </label>
                    <div className="payout-dialog-actions"><button type="button" className="secondary" disabled={payoutSubmitting} onClick={closePayoutForm}>Cancel</button><button type="submit" className="primary" disabled={!canSavePayout}>{payoutSubmitting ? 'Uploading…' : payoutForm.verifying ? 'Scanning…' : 'Save payout'}</button></div>
                </form>
            </section>
        </div>;
        })()}
        {selectedEditor && <div className="payout-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) setSelectedEditor(null); }}>
            <section className="payout-dialog editor-detail-dialog" role="dialog" aria-modal="true" aria-labelledby="editor-detail-title">
                <div className="payout-dialog-heading"><div><p className="eyebrow">EDITOR PROFILE</p><h2 id="editor-detail-title">{selectedEditor.name}</h2></div><button type="button" className="payout-close" aria-label="Close editor profile" onClick={() => setSelectedEditor(null)}>×</button></div>
                <dl className="editor-detail-grid">
                    <div><dt>Email</dt><dd>{selectedEditor.email || 'Not provided'}</dd></div>
                    <div><dt>Phone</dt><dd>{selectedEditor.phone || 'Not provided'}</dd></div>
                    <div><dt>Role</dt><dd>{selectedEditor.roleType || 'Editor'}</dd></div>
                    <div><dt>Account</dt><dd>{selectedEditor.active ? 'Active' : 'Inactive'}</dd></div>
                </dl>
                <div className="editor-detail-projects"><strong>Assigned projects</strong>{projects.filter((project) => String(project.assignedEditor?._id || project.assignedEditor) === String(selectedEditor._id)).length ? <ul>{projects.filter((project) => String(project.assignedEditor?._id || project.assignedEditor) === String(selectedEditor._id)).map((project) => <li key={project._id}>{project.name} <span>{project.status}</span></li>)}</ul> : <p>No assigned projects.</p>}</div>
                <div className="payout-dialog-actions"><button type="button" className="secondary" onClick={() => setSelectedEditor(null)}>Close</button><button type="button" className="primary" disabled={managingEditorId === selectedEditor._id} onClick={() => manageEditor(selectedEditor)}>{managingEditorId === selectedEditor._id ? 'Saving…' : selectedEditor.active ? 'Deactivate account' : 'Activate account'}</button></div>
            </section>
        </div>}
        {screenshotPreview && <div className="payout-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) setScreenshotPreview(null); }}>
            <section className="payout-dialog payout-preview-dialog" role="dialog" aria-modal="true" aria-labelledby="screenshot-preview-title">
                <div className="payout-dialog-heading"><div><p className="eyebrow">PAYOUT SCREENSHOT</p><h2 id="screenshot-preview-title">{screenshotPreview.editorName}</h2><small>{money(screenshotPreview.amount)}</small></div><button type="button" className="payout-close" aria-label="Close screenshot preview" onClick={() => setScreenshotPreview(null)}>×</button></div>
                <img className="payout-preview-image" src={screenshotPreview.url} alt={`Payout screenshot for ${screenshotPreview.editorName}`} />
            </section>
        </div>}
        {payoutToDelete && <div className="payout-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget && !payoutDeleting) setPayoutToDelete(null); }}>
            <section className="payout-dialog" role="dialog" aria-modal="true" aria-labelledby="delete-screenshot-title">
                <div className="payout-dialog-heading"><div><p className="eyebrow">REMOVE FILE</p><h2 id="delete-screenshot-title">Delete screenshot?</h2></div><button type="button" className="payout-close" aria-label="Close delete confirmation" disabled={payoutDeleting} onClick={() => setPayoutToDelete(null)}>×</button></div>
                <p className="payout-delete-copy">This removes the image only. The payout record and wallet balance will stay unchanged.</p>
                <div className="payout-dialog-actions"><button type="button" className="secondary" disabled={payoutDeleting} onClick={() => setPayoutToDelete(null)}>Cancel</button><button type="button" className="primary payout-delete-confirm" disabled={payoutDeleting} onClick={deletePayoutScreenshot}>{payoutDeleting ? 'Deleting…' : 'Delete screenshot'}</button></div>
            </section>
        </div>}
        {reworkTarget && <div className="payout-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) closeReworkModal(); }}>
            <section className="payout-dialog rework-dialog" role="dialog" aria-modal="true" aria-labelledby="rework-title">
                <div className="payout-dialog-heading">
                    <div>
                        <p className="eyebrow">SEND REWORK TO EDITOR</p>
                        <h2 id="rework-title">{reworkTarget.project?.name}</h2>
                        <small>Editor: {reworkTarget.editor?.name || 'Editor'}</small>
                    </div>
                    <button type="button" className="payout-close" aria-label="Close rework modal" disabled={reworkSubmitting} onClick={closeReworkModal}>×</button>
                </div>
                <form onSubmit={submitRework}>
                    {recordError && <div className="alert">{recordError}</div>}
                    <div className="voice-recorder-box">
                        <div className="voice-recorder-head">
                            <strong>🎙 Voice instructions</strong>
                            {recording && <span className="voice-rec-badge"><i></i> Recording {pad2(Math.floor(recordSeconds / 60))}:{pad2(recordSeconds % 60)}</span>}
                        </div>
                        <div className="voice-recorder-controls">
                            {!recording ? (
                                <button type="button" className="secondary" disabled={reworkSubmitting} onClick={startVoiceRecording}>
                                    {reworkAudioUrl ? '🎙 Re-record voice' : '🎙 Record voice'}
                                </button>
                            ) : (
                                <button type="button" className="primary voice-stop-btn" onClick={stopVoiceRecording}>⏹ Stop recording</button>
                            )}
                            {reworkAudioUrl && !recording && (
                                <button type="button" className="secondary compact" disabled={reworkSubmitting} onClick={clearRecordedVoice}>Remove audio</button>
                            )}
                        </div>
                        {reworkAudioUrl && <audio className="voice-player" controls src={reworkAudioUrl} />}
                        {!reworkAudioUrl && !recording && <small className="voice-hint">Record your voice explaining the edit changes clearly.</small>}
                    </div>
                    <label className="payout-field">Text note (optional if voice recorded)
                        <textarea className="rework-textarea" rows="3" placeholder="Mention timestamps or extra notes for the editor..." value={reworkComment} onChange={(e) => setReworkComment(e.target.value)} />
                    </label>
                    <label className="payout-field">Rework deadline (Date &amp; Time)
                        <DeadlineDateTimePicker value={reworkDeadline} onChange={(val) => setReworkDeadline(val)} placeholder="Keep existing or pick new deadline" />
                    </label>
                    <div className="payout-dialog-actions">
                        <button type="button" className="secondary" disabled={reworkSubmitting} onClick={closeReworkModal}>Cancel</button>
                        <button type="submit" className="primary" disabled={reworkSubmitting || recording}>{reworkSubmitting ? 'Sending…' : 'Send Rework →'}</button>
                    </div>
                </form>
            </section>
        </div>}
        {chatProject && <ProjectChatModal project={chatProject} currentUser={user} onClose={() => setChatProject(null)} />}
        {createUserModal && (
            <div className="payout-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) closeCreateUserModal(); }}>
                <section className="payout-dialog user-create-dialog" role="dialog" aria-modal="true" aria-labelledby="create-user-title">
                    <div className="payout-dialog-heading">
                        <div>
                            <p className="eyebrow">USER ONBOARDING</p>
                            <h2 id="create-user-title">{createUserModal.mode === 'invite' ? 'Generate invite link' : `Create ${getRoleOption(createUserModal.role).shortLabel}`}</h2>
                        </div>
                        <button type="button" className="payout-close" aria-label="Close create account dialog" disabled={createUserModal.submitting} onClick={closeCreateUserModal}>×</button>
                    </div>
                    <div className="invite-mode-tabs" role="tablist" aria-label="Onboarding method">
                        <button type="button" className={createUserModal.mode === 'invite' ? 'active' : ''} disabled={createUserModal.submitting} onClick={() => setCreateUserModal((prev) => prev ? { ...prev, mode: 'invite', error: '', generatedLink: '' } : prev)}>Invite link</button>
                        <button type="button" className={createUserModal.mode === 'direct' ? 'active' : ''} disabled={createUserModal.submitting} onClick={() => setCreateUserModal((prev) => prev ? { ...prev, mode: 'direct', error: '', generatedLink: '' } : prev)}>Create directly</button>
                    </div>
                    <RoleSelectorGrid value={createUserModal.role} onChange={(nextRole) => setCreateUserModal((prev) => prev ? { ...prev, role: nextRole, error: '', generatedLink: '' } : prev)} disabled={createUserModal.submitting} className="create-user-role-tabs" ariaLabel="Account role" />
                    {createUserModal.generatedLink ? (
                        <div className="invite-link-result">
                            <div className="login-notice" role="status">
                                ✓ Welcome invite link generated for <strong>{createUserModal.email}</strong> ({roleLabel(createUserModal.role, createUserModal.role === 'editor' ? createUserModal.roleType : undefined)}){createUserModal.emailSent ? ' and sent with a welcome email!' : '.'}
                            </div>
                            {createUserModal.emailError && <div className="alert">Email warning: {createUserModal.emailError} — copy and share the invite link manually below.</div>}
                            <label className="payout-field">Shareable invite link (valid 7 days)
                                <div className="invite-copy-row">
                                    <input readOnly value={createUserModal.generatedLink} onFocus={(e) => e.target.select()} />
                                    <button type="button" className="primary compact" onClick={copyGeneratedInvite}>{createUserModal.copied ? 'Copied!' : 'Copy link'}</button>
                                </div>
                                <small>When the user opens this link, they can enter their name and sign straight in.</small>
                            </label>
                            <div className="payout-dialog-actions">
                                <button type="button" className="secondary" onClick={() => setCreateUserModal((prev) => prev ? { ...prev, name: '', email: '', generatedLink: '', emailError: '', copied: false, error: '' } : prev)}>Invite another</button>
                                <button type="button" className="primary" onClick={closeCreateUserModal}>Done</button>
                            </div>
                        </div>
                    ) : (
                        <form onSubmit={submitCreateUser}>
                            {createUserModal.error && <div className="alert">{createUserModal.error}</div>}
                            <label className="payout-field">{createUserModal.mode === 'invite' ? 'Full name (optional — for welcome email)' : 'Full name'}
                                <input required={createUserModal.mode === 'direct'} autoFocus placeholder={createUserModal.role === 'admin' ? 'e.g. Karthik' : 'e.g. Arun Kumar'} value={createUserModal.name} onChange={(e) => setCreateUserModal((prev) => prev ? { ...prev, name: e.target.value } : prev)} />
                            </label>
                            <label className="payout-field">Email address
                                <input type="email" required autoFocus={createUserModal.mode === 'invite'} placeholder="newuser@example.com" value={createUserModal.email} onChange={(e) => setCreateUserModal((prev) => prev ? { ...prev, email: e.target.value } : prev)} />
                            </label>
                            {createUserModal.mode === 'direct' && (
                                <label className="payout-field">Phone / WhatsApp (optional)
                                    <input type="tel" placeholder="919876543210" value={createUserModal.phone} onChange={(e) => setCreateUserModal((prev) => prev ? { ...prev, phone: e.target.value } : prev)} />
                                </label>
                            )}
                            {createUserModal.role === 'client' && (
                                <>
                                    <label className="payout-field">Assign Project Manager (optional)
                                        <select className="manager-assign-select" value={createUserModal.assignedManager || ''} onChange={(e) => setCreateUserModal((prev) => prev ? { ...prev, assignedManager: e.target.value } : prev)}>
                                            <option value="">Unassigned (assign later)</option>
                                            {managers.map((mgr) => (
                                                <option key={mgr._id} value={mgr._id}>{mgr.name}{mgr.active ? '' : ' (Inactive)'}</option>
                                            ))}
                                        </select>
                                    </label>
                                    {createUserModal.mode === 'direct' && (
                                        <label className="payout-field">Videos per month (optional)
                                            <input type="number" min="0" placeholder="e.g. 12" value={createUserModal.monthlyVideoTarget || ''} onChange={(e) => setCreateUserModal((prev) => prev ? { ...prev, monthlyVideoTarget: e.target.value } : prev)} />
                                            <small>Appears in Project Manager&apos;s Projects page to track sent &amp; balance counts.</small>
                                        </label>
                                    )}
                                </>
                            )}
                            {createUserModal.role === 'editor' && (
                                <div className="role-type-field">
                                    <span>Role type</span>
                                    <div className="role-type-cards" role="radiogroup" aria-label="Role type">
                                        {[
                                            ['Editor', '✂', 'Video editing & cuts'],
                                            ['Designer', '✦', 'Motion & graphics']
                                        ].map(([val, icon, desc]) => (
                                            <button
                                                key={val}
                                                type="button"
                                                role="radio"
                                                aria-checked={createUserModal.roleType === val}
                                                className={`role-type-card ${createUserModal.roleType === val ? 'active' : ''}`}
                                                onClick={() => setCreateUserModal((prev) => prev ? { ...prev, roleType: val } : prev)}
                                            >
                                                <span className="role-type-icon">{icon}</span>
                                                <div>
                                                    <strong>{val}</strong>
                                                    <small>{desc}</small>
                                                </div>
                                                <i className="role-type-check">{createUserModal.roleType === val ? '✓' : ''}</i>
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            )}
                            {createUserModal.mode === 'direct' && (
                                <label className="payout-field">Password (optional)
                                    <input type="password" minLength={8} placeholder="Leave blank for Email OTP login" value={createUserModal.password} onChange={(e) => setCreateUserModal((prev) => prev ? { ...prev, password: e.target.value } : prev)} />
                                    <small>User can sign in immediately using Email OTP sent to their email.</small>
                                </label>
                            )}
                            {createUserModal.mode === 'invite' && (
                                <small className="voice-hint">Generates a single-use invite link bound to this email and role (expires in 7 days).</small>
                            )}
                            <div className="payout-dialog-actions">
                                <button type="button" className="secondary" disabled={createUserModal.submitting} onClick={closeCreateUserModal}>Cancel</button>
                                <button type="submit" className="primary" disabled={createUserModal.submitting}>
                                    {createUserModal.submitting ? 'Generating…' : createUserModal.mode === 'invite' ? 'Generate invite link →' : `Create ${getRoleOption(createUserModal.role).shortLabel} →`}
                                </button>
                            </div>
                        </form>
                    )}
                </section>
            </div>
        )}
        {editingManager && (
            <div className="payout-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget && !editingManager.saving) setEditingManager(null); }}>
                <section className="payout-dialog" role="dialog" aria-modal="true" aria-labelledby="edit-manager-title">
                    <div className="payout-dialog-heading">
                        <div>
                            <p className="eyebrow">MANAGER DETAILS</p>
                            <h2 id="edit-manager-title">Edit manager</h2>
                        </div>
                        <button type="button" className="payout-close" disabled={editingManager.saving} onClick={() => setEditingManager(null)}>×</button>
                    </div>
                    <form onSubmit={saveEditedManager}>
                        {editingManager.error && <div className="alert">{editingManager.error}</div>}
                        <label className="payout-field">Manager name
                            <input required value={editingManager.name} onChange={(e) => setEditingManager((prev) => prev ? { ...prev, name: e.target.value } : prev)} />
                        </label>
                        <label className="payout-field">Login email (for Email OTP)
                            <input type="email" required value={editingManager.email} onChange={(e) => setEditingManager((prev) => prev ? { ...prev, email: e.target.value } : prev)} />
                        </label>
                        <label className="payout-field">Phone / WhatsApp (optional)
                            <input type="tel" placeholder="919876543210" value={editingManager.phone} onChange={(e) => setEditingManager((prev) => prev ? { ...prev, phone: e.target.value } : prev)} />
                        </label>
                        <div className="payout-dialog-actions">
                            <button type="button" className="secondary" disabled={editingManager.saving} onClick={() => setEditingManager(null)}>Cancel</button>
                            <button type="submit" className="primary" disabled={editingManager.saving}>{editingManager.saving ? 'Saving…' : 'Save changes ✓'}</button>
                        </div>
                    </form>
                </section>
            </div>
        )}
    </>;
}

function PmInvoicesSection() {
    const getDefaultDates = (monthVal, dayVal) => {
        const ym = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(monthVal || '')) ? monthVal : new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 7);
        const [y, m] = ym.split('-').map(Number);
        const maxDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
        const endD = Math.max(1, Math.min(maxDay, Number(dayVal || 25) || 25));
        return {
            monthKey: ym,
            start: `${ym}-01`,
            end: `${ym}-${String(endD).padStart(2, '0')}`
        };
    };

    const initialIstMonth = new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 7);
    const [invoices, setInvoices] = useState([]);
    const [clients, setClients] = useState([]);
    const [selectedClientId, setSelectedClientId] = useState('');
    const [billingCfg, setBillingCfg] = useState({
        billingDay: 25,
        ratePerVideo: 0,
        manualVideoCount: '',
        autoSendInvoice: true,
        billingCountMode: 'given'
    });
    const [genForm, setGenForm] = useState(() => {
        const d = getDefaultDates(initialIstMonth, 25);
        return {
            monthKey: d.monthKey,
            periodStart: d.start,
            periodEnd: d.end,
            videoCount: '',
            ratePerVideo: '',
            taxPercent: '0',
            invoiceNumber: '',
            notes: ''
        };
    });
    const [preview, setPreview] = useState(null);
    const [previewModalInvoice, setPreviewModalInvoice] = useState(null);
    const [sampleTemplate, setSampleTemplate] = useState(null);
    const [uploadingSample, setUploadingSample] = useState(false);
    const [pdfPreviewUrl, setPdfPreviewUrl] = useState('');
    const [loadingPdfPreview, setLoadingPdfPreview] = useState(false);
    const [customValues, setCustomValues] = useState({});
    const [loading, setLoading] = useState(true);
    const [savingCfg, setSavingCfg] = useState(false);
    const [submittingInv, setSubmittingInv] = useState(false);
    const [runningAuto, setRunningAuto] = useState(false);
    const [sendingId, setSendingId] = useState('');
    const [notice, setNotice] = useState('');
    const [error, setError] = useState('');

    const syncClientInputs = (clientDoc) => {
        if (!clientDoc) return;
        const bDay = Number(clientDoc.billingDay || 25);
        const mode = clientDoc.billingCountMode || 'given';
        setBillingCfg({
            billingDay: bDay,
            ratePerVideo: mode === 'given' ? 0 : Number(clientDoc.ratePerVideo || 0),
            manualVideoCount: mode === 'given' ? '' : (clientDoc.manualVideoCount !== null && clientDoc.manualVideoCount !== undefined ? String(clientDoc.manualVideoCount) : ''),
            autoSendInvoice: clientDoc.autoSendInvoice !== false,
            billingCountMode: mode
        });
        setGenForm((prev) => {
            const dates = getDefaultDates(prev.monthKey || initialIstMonth, bDay);
            return {
                ...prev,
                periodStart: dates.start,
                periodEnd: dates.end,
                videoCount: mode === 'given' ? '' : (clientDoc.manualVideoCount !== null && clientDoc.manualVideoCount !== undefined ? String(clientDoc.manualVideoCount) : ''),
                ratePerVideo: mode === 'given' ? '' : (Number(clientDoc.ratePerVideo || 0) > 0 ? String(clientDoc.ratePerVideo) : '')
            };
        });
    };

    const loadInvoices = async () => {
        setLoading(true);
        try {
            const [data, tplData] = await Promise.all([
                api('/api/pm/invoices'),
                api('/api/pm/invoice-template').catch(() => ({ template: null }))
            ]);
            const listClients = data.clients || [];
            setInvoices(data.invoices || []);
            setClients(listClients);
            setSampleTemplate(tplData?.template || null);
            if (!selectedClientId && listClients.length > 0) {
                setSelectedClientId(listClients[0]._id);
                syncClientInputs(listClients[0]);
            } else if (selectedClientId) {
                const current = listClients.find((c) => String(c._id) === String(selectedClientId));
                if (current) syncClientInputs(current);
            }
            setError('');
        } catch (e) {
            setError(e.message);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        loadInvoices();
    }, []);

    useEffect(() => {
        if (!selectedClientId) {
            setPdfPreviewUrl((prev) => { if (prev) URL.revokeObjectURL(prev); return ''; });
            return;
        }
        let cancelled = false;
        const timer = window.setTimeout(async () => {
            setLoadingPdfPreview(true);
            try {
                const startIso = genForm.periodStart ? `${genForm.periodStart}T00:00:00+05:30` : undefined;
                const endIso = genForm.periodEnd ? `${genForm.periodEnd}T23:59:59+05:30` : undefined;
                const blob = await apiBlob('/api/pm/invoices/preview-pdf', {
                    method: 'POST',
                    body: JSON.stringify({
                        clientId: selectedClientId,
                        monthKey: genForm.monthKey,
                        billingDay: Number(billingCfg.billingDay || 25),
                        periodStart: startIso,
                        periodEnd: endIso,
                        ...(genForm.videoCount !== '' ? { videoCount: Number(genForm.videoCount) } : {}),
                        ...(genForm.ratePerVideo !== '' ? { ratePerVideo: Number(genForm.ratePerVideo) } : {}),
                        taxPercent: Number(genForm.taxPercent || 0),
                        countMode: billingCfg.billingCountMode || 'given',
                        invoiceNumber: genForm.invoiceNumber.trim() || undefined,
                        notes: genForm.notes.trim(),
                        customValues
                    })
                });
                if (cancelled) return;
                const nextUrl = URL.createObjectURL(blob);
                setPdfPreviewUrl((prev) => { if (prev) URL.revokeObjectURL(prev); return nextUrl; });
            } catch (e) {
                if (!cancelled) setError(e.message);
            } finally {
                if (!cancelled) setLoadingPdfPreview(false);
            }
        }, 220);
        return () => {
            cancelled = true;
            window.clearTimeout(timer);
        };
    }, [sampleTemplate?._id, selectedClientId, genForm.monthKey, genForm.periodStart, genForm.periodEnd, genForm.videoCount, genForm.ratePerVideo, genForm.taxPercent, genForm.invoiceNumber, genForm.notes, billingCfg.billingCountMode, customValues]);

    useEffect(() => () => {
        setPdfPreviewUrl((prev) => { if (prev) URL.revokeObjectURL(prev); return ''; });
    }, []);

    const uploadSamplePdf = async (file) => {
        if (!file) return;
        setUploadingSample(true);
        setError('');
        setNotice('');
        try {
            const fd = new FormData();
            fd.append('samplePdf', file);
            const res = await api('/api/pm/invoice-template', { method: 'POST', body: fd });
            setSampleTemplate(res.template || null);
            const detectedCount = res.template?.detectedPlaceholders?.length || 0;
            setNotice(detectedCount > 0
                ? `Uploaded "${res.template.name}" (${detectedCount} bracket field${detectedCount === 1 ? '' : 's'} detected: ${res.template.detectedPlaceholders.join(', ')}).`
                : `Uploaded "${res.template?.name || 'sample invoice'}" PDF. No [bracket] placeholders detected — check brackets like [Number of Videos].`);
        } catch (e) {
            setError(e.message);
        } finally {
            setUploadingSample(false);
        }
    };

    const removeSamplePdf = async () => {
        setUploadingSample(true);
        setError('');
        try {
            await api('/api/pm/invoice-template', { method: 'DELETE' });
            setSampleTemplate(null);
            setCustomValues({});
            setNotice('Sample invoice PDF removed. Using default invoice layout.');
        } catch (e) {
            setError(e.message);
        } finally {
            setUploadingSample(false);
        }
    };

    const downloadInvoicePdf = async (inv, openInTab = false) => {
        try {
            const blob = await apiBlob(`/api/pm/invoices/${inv._id}/pdf?download=${openInTab ? '0' : '1'}`);
            const url = URL.createObjectURL(blob);
            if (openInTab) {
                window.open(url, '_blank', 'noopener');
            } else {
                const a = document.createElement('a');
                a.href = url;
                a.download = `Invoice-${inv.invoiceNumber}.pdf`;
                document.body.appendChild(a);
                a.click();
                a.remove();
            }
            window.setTimeout(() => URL.revokeObjectURL(url), 15000);
        } catch (e) {
            setError(e.message);
        }
    };

    const fetchPreview = async (cid = selectedClientId, customForm = genForm, cfg = billingCfg) => {
        if (!cid) { setPreview(null); return; }
        try {
            const startIso = customForm.periodStart ? `${customForm.periodStart}T00:00:00+05:30` : undefined;
            const endIso = customForm.periodEnd ? `${customForm.periodEnd}T23:59:59+05:30` : undefined;
            const res = await api('/api/pm/invoices/preview', {
                method: 'POST',
                body: JSON.stringify({
                    clientId: cid,
                    monthKey: customForm.monthKey,
                    billingDay: Number(cfg.billingDay || 25),
                    periodStart: startIso,
                    periodEnd: endIso,
                    ...(customForm.videoCount !== '' ? { videoCount: Number(customForm.videoCount) } : {}),
                    ...(customForm.ratePerVideo !== '' ? { ratePerVideo: Number(customForm.ratePerVideo) } : {}),
                    taxPercent: Number(genForm.taxPercent || 0),
                    countMode: cfg.billingCountMode || 'given'
                })
            });
            setPreview(res);
            setError('');
        } catch (e) {
            setError(e.message);
        }
    };

    useEffect(() => {
        if (selectedClientId) fetchPreview(selectedClientId, genForm, billingCfg);
    }, [selectedClientId, genForm.monthKey, genForm.periodStart, genForm.periodEnd, genForm.videoCount, genForm.ratePerVideo, genForm.taxPercent, billingCfg.billingCountMode]);

    const handleSelectClient = (cid) => {
        setSelectedClientId(cid);
        const found = clients.find((c) => String(c._id) === String(cid));
        if (found) syncClientInputs(found);
    };

    const toggleAutoSendOn25th = async (checked) => {
        if (!selectedClientId || savingCfg) return;
        setSavingCfg(true);
        setError('');
        setNotice('');
        try {
            const updated = await api(`/api/pm/clients/${selectedClientId}/billing`, {
                method: 'PATCH',
                body: JSON.stringify({
                    billingDay: Number(billingCfg.billingDay || 25),
                    ratePerVideo: Number(billingCfg.ratePerVideo || 0),
                    manualVideoCount: billingCfg.manualVideoCount === '' ? null : Number(billingCfg.manualVideoCount),
                    autoSendInvoice: Boolean(checked),
                    billingCountMode: billingCfg.billingCountMode || 'given'
                })
            });
            setClients((prev) => prev.map((c) => c._id === updated._id ? updated : c));
            setBillingCfg((prev) => ({ ...prev, autoSendInvoice: updated.autoSendInvoice }));
            setNotice(updated.autoSendInvoice
                ? `Auto-send enabled: ${updated.name} will automatically receive the 1st–25th invoice on day ${updated.billingDay} every month.`
                : `Auto-send paused for ${updated.name}.`);
        } catch (e) {
            setError(e.message);
        } finally {
            setSavingCfg(false);
        }
    };

    const saveClientBilling = async (event) => {
        event.preventDefault();
        if (!selectedClientId || savingCfg) return;
        setSavingCfg(true);
        setError('');
        setNotice('');
        try {
            const updated = await api(`/api/pm/clients/${selectedClientId}/billing`, {
                method: 'PATCH',
                body: JSON.stringify({
                    billingDay: Number(billingCfg.billingDay || 25),
                    ratePerVideo: Number(billingCfg.ratePerVideo || 0),
                    manualVideoCount: billingCfg.manualVideoCount === '' ? null : Number(billingCfg.manualVideoCount),
                    autoSendInvoice: Boolean(billingCfg.autoSendInvoice),
                    billingCountMode: billingCfg.billingCountMode || 'given'
                })
            });
            setClients((prev) => prev.map((c) => c._id === updated._id ? updated : c));
            syncClientInputs(updated);
            setNotice(`Saved auto-invoice settings for ${updated.name} (Day ${updated.billingDay}, ${updated.autoSendInvoice ? 'Auto-send ON' : 'OFF'}).`);
        } catch (e) {
            setError(e.message);
        } finally {
            setSavingCfg(false);
        }
    };

    const generateInvoice = async (sendEmailNow) => {
        if (!selectedClientId || submittingInv) return;
        setSubmittingInv(true);
        setError('');
        setNotice('');
        try {
            const startIso = genForm.periodStart ? `${genForm.periodStart}T00:00:00+05:30` : undefined;
            const endIso = genForm.periodEnd ? `${genForm.periodEnd}T23:59:59+05:30` : undefined;
            const data = await api('/api/pm/invoices', {
                method: 'POST',
                body: JSON.stringify({
                    clientId: selectedClientId,
                    monthKey: genForm.monthKey,
                    billingDay: Number(billingCfg.billingDay || 25),
                    periodStart: startIso,
                    periodEnd: endIso,
                    ...(genForm.videoCount !== '' ? { videoCount: Number(genForm.videoCount) } : {}),
                    ...(genForm.ratePerVideo !== '' ? { ratePerVideo: Number(genForm.ratePerVideo) } : {}),
                    taxPercent: Number(genForm.taxPercent || 0),
                    invoiceNumber: genForm.invoiceNumber.trim() || undefined,
                    notes: genForm.notes.trim(),
                    countMode: billingCfg.billingCountMode,
                    customValues,
                    sendEmailNow
                })
            });
            setInvoices((prev) => [data.invoice, ...prev]);
            setGenForm((prev) => ({ ...prev, invoiceNumber: '' }));
            if (sendEmailNow) {
                setNotice(data.emailSent
                    ? `Invoice ${data.invoice.invoiceNumber} generated & sent${data.templateUsed ? ' with filled Sample PDF attached' : ''} to ${data.invoice.clientEmail}!`
                    : `Invoice ${data.invoice.invoiceNumber} saved, but email failed (${data.emailError || 'check SMTP'}).`);
            } else {
                setNotice(`Invoice ${data.invoice.invoiceNumber} saved as Draft.`);
            }
        } catch (e) {
            setError(e.message);
        } finally {
            setSubmittingInv(false);
        }
    };

    const resendInvoice = async (inv) => {
        setSendingId(inv._id);
        setError('');
        setNotice('');
        try {
            const res = await api(`/api/pm/invoices/${inv._id}/send`, { method: 'POST', body: '{}' });
            setInvoices((prev) => prev.map((x) => x._id === res.invoice._id ? res.invoice : x));
            setNotice(res.emailSent
                ? `Invoice ${res.invoice.invoiceNumber} emailed to ${res.invoice.clientEmail}!`
                : `Email failed (${res.emailError || 'check SMTP'}).`);
        } catch (e) {
            setError(e.message);
        } finally {
            setSendingId('');
        }
    };

    const markInvoiceStatus = async (inv, status) => {
        try {
            const updated = await api(`/api/pm/invoices/${inv._id}/status`, {
                method: 'PATCH',
                body: JSON.stringify({ status })
            });
            setInvoices((prev) => prev.map((x) => x._id === updated._id ? updated : x));
        } catch (e) {
            setError(e.message);
        }
    };

    const runAutoCheckNow = async () => {
        if (runningAuto) return;
        setRunningAuto(true);
        setError('');
        setNotice('');
        try {
            const res = await api('/api/pm/invoices/run-auto', { method: 'POST', body: '{}' });
            await loadInvoices();
            const sentCount = (res.results || []).filter((r) => r.emailSent).length;
            setNotice(`Auto-billing check for ${res.monthKey} (day ${res.billingDay}): ${res.processed} matching client(s), ${sentCount} invoice(s) sent.`);
        } catch (e) {
            setError(e.message);
        } finally {
            setRunningAuto(false);
        }
    };

    const activePreview = previewModalInvoice || preview;

    return <>
        <Header
            title="Invoices"
            subtitle="Automatically collects all client projects given from 1st to 25th with quoted amounts, fills your Sample PDF, and emails on the 25th."
            action={
                <button type="button" className="secondary" disabled={runningAuto} onClick={runAutoCheckNow}>
                    {runningAuto ? 'Running…' : '⚡ Send Due 25th Invoices'}
                </button>
            }
        />
        {error && <div className="alert page-alert">{error}</div>}
        {notice && <div className="login-notice page-alert admin-notice-banner" role="status"><span>✓ {notice}</span><button type="button" className="notice-dismiss" aria-label="Dismiss notice" onClick={() => setNotice('')}>×</button></div>}
        {loading && clients.length === 0 ? (
            <div className="empty">Loading invoice studio…</div>
        ) : clients.length === 0 ? (
            <div className="empty wallet-empty-card">
                <strong>No Client accounts yet</strong>
                <p>When Admin creates Client accounts, you can configure per-video pricing and generate monthly invoices here.</p>
            </div>
        ) : (
            <>
            <section className="invoice-template-bar">
                <div className="invoice-template-info">
                    <p className="eyebrow">SAMPLE INVOICE TEMPLATE (PDF)</p>
                    {sampleTemplate ? (
                        <>
                            <strong>📄 {sampleTemplate.name} ({sampleTemplate.pageCount || 1} page{sampleTemplate.pageCount === 1 ? '' : 's'})</strong>
                            <small>
                                {(sampleTemplate.detectedPlaceholders || []).length > 0
                                    ? `Auto-filling placeholders: ${sampleTemplate.detectedPlaceholders.join(', ')}`
                                    : 'PDF attached — put labels in [brackets] (e.g. [Number of Videos], [Total Amount]) so values auto-replace.'}
                            </small>
                        </>
                    ) : (
                        <>
                            <strong>Befhue Sample Invoice PDF (Active)</strong>
                            <small>Uses your Befhue PDF invoice design automatically (Client Name, Invoice Date, 1st–25th Videos, Given Dates &amp; Total Due). Or upload a custom PDF anytime.</small>
                        </>
                    )}
                </div>
                <div className="invoice-template-actions">
                    <label className={sampleTemplate ? 'secondary compact invoice-upload-label' : 'primary compact invoice-upload-label'}>
                        {uploadingSample ? 'Uploading…' : sampleTemplate ? 'Replace Sample PDF' : '↑ Upload Sample Invoice (PDF)'}
                        <input
                            type="file"
                            accept="application/pdf,.pdf"
                            disabled={uploadingSample}
                            onChange={(e) => {
                                const file = e.target.files?.[0];
                                e.target.value = '';
                                if (file) uploadSamplePdf(file);
                            }}
                        />
                    </label>
                    {sampleTemplate && (
                        <button type="button" className="secondary compact payout-delete" disabled={uploadingSample} onClick={removeSamplePdf}>Remove</button>
                    )}
                </div>
            </section>
            <div className="invoice-studio-grid">
                <div className="invoice-controls-col">
                    <div className="settings-card invoice-config-card">
                        <div className="settings-heading">
                            <div className="avatar">⚡</div>
                            <div>
                                <p className="eyebrow">AUTO MONTHLY BILLING (1ST – 25TH)</p>
                                <h2>Auto-collected projects &amp; send on 25th</h2>
                            </div>
                        </div>

                        <div className="form-grid">
                            <label>Select Client
                                <select className="manager-assign-select" value={selectedClientId} onChange={(e) => handleSelectClient(e.target.value)}>
                                    {clients.map((c) => (
                                        <option key={c._id} value={c._id}>
                                            {c.name} ({c.email})
                                        </option>
                                    ))}
                                </select>
                            </label>
                            <label>Billing month (1st – 25th)
                                <input type="month" value={genForm.monthKey} onChange={(e) => {
                                    const ym = e.target.value;
                                    const dates = getDefaultDates(ym, billingCfg.billingDay);
                                    setGenForm((prev) => ({ ...prev, monthKey: dates.monthKey, periodStart: dates.start, periodEnd: dates.end }));
                                }} />
                            </label>
                        </div>

                        <div className="invoice-auto-summary">
                            <div>
                                <small>TOTAL VIDEOS (1–25)</small>
                                <strong>{preview?.videoCount ?? 0}</strong>
                            </div>
                            <div>
                                <small>QUOTED TOTAL</small>
                                <strong>{money(preview?.totalAmount || 0)}</strong>
                            </div>
                            <div>
                                <small>AUTO-SEND DAY</small>
                                <strong>{billingCfg.billingDay}th Monthly</strong>
                            </div>
                        </div>

                        <label className="invoice-checkbox-row">
                            <input
                                type="checkbox"
                                checked={billingCfg.autoSendInvoice}
                                disabled={savingCfg}
                                onChange={(e) => toggleAutoSendOn25th(e.target.checked)}
                            />
                            <span>Auto-revise Sample PDF &amp; email client every month on the {billingCfg.billingDay}th (9:00 AM IST)</span>
                        </label>

                        <div className="invoice-collected-list">
                            <small className="invoice-custom-heading">Projects collected ({genForm.periodStart} → {genForm.periodEnd})</small>
                            {(!preview?.items || preview.items.length === 0) ? (
                                <p className="invoice-empty-note">No projects given by this client in this 1st–25th window yet.</p>
                            ) : (
                                <div className="invoice-mini-items">
                                    {preview.items.map((it, idx) => (
                                        <div key={it.projectId || idx} className="invoice-mini-row">
                                            <span>{idx + 1}. {it.name}</span>
                                            <small>{formatDeadline(it.givenAt || it.deliveredAt).split(',')[0]}</small>
                                            <strong>{money(it.amount)}</strong>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>

                        {(sampleTemplate?.customPlaceholders || []).length > 0 && (
                            <div className="invoice-custom-fields">
                                <small className="invoice-custom-heading">Sample PDF custom fields</small>
                                <div className="form-grid">
                                    {sampleTemplate.customPlaceholders.map((fieldKey) => (
                                        <label key={fieldKey}>{fieldKey}
                                            <input
                                                placeholder={`Enter ${fieldKey.replace(/^[\[\{\(]+|[\]\}\)]+$/g, '')}`}
                                                value={customValues[fieldKey] || ''}
                                                onChange={(e) => setCustomValues((prev) => ({ ...prev, [fieldKey]: e.target.value }))}
                                            />
                                        </label>
                                    ))}
                                </div>
                            </div>
                        )}

                        <details className="invoice-advanced-details">
                            <summary>Optional overrides (notes, custom rate, manual count, dates)</summary>
                            <form className="invoice-advanced-body" onSubmit={saveClientBilling}>
                                <div className="form-grid">
                                    <label>Project source
                                        <select className="manager-assign-select" value={billingCfg.billingCountMode} onChange={(e) => setBillingCfg((prev) => ({ ...prev, billingCountMode: e.target.value }))}>
                                            <option value="given">All projects given (1st–25th) · Quoted amounts</option>
                                            <option value="delivered">Delivered + Completed only</option>
                                            <option value="completed">Client Approved only</option>
                                        </select>
                                    </label>
                                    <label>Auto-send day (1–28)
                                        <input type="number" min="1" max="28" value={billingCfg.billingDay} onChange={(e) => {
                                            const val = Math.max(1, Math.min(28, Number(e.target.value || 25)));
                                            setBillingCfg((prev) => ({ ...prev, billingDay: val }));
                                            setGenForm((prev) => {
                                                const dates = getDefaultDates(prev.monthKey, val);
                                                return { ...prev, periodStart: dates.start, periodEnd: dates.end };
                                            });
                                        }} />
                                    </label>
                                    <label>From date
                                        <input type="date" value={genForm.periodStart} onChange={(e) => setGenForm((prev) => ({ ...prev, periodStart: e.target.value }))} />
                                    </label>
                                    <label>To date
                                        <input type="date" value={genForm.periodEnd} onChange={(e) => setGenForm((prev) => ({ ...prev, periodEnd: e.target.value }))} />
                                    </label>
                                    <label>Override video count
                                        <input type="number" min="0" placeholder={`Auto (${preview?.autoCalculatedCount ?? 0})`} value={genForm.videoCount} onChange={(e) => {
                                            const val = e.target.value;
                                            setBillingCfg((prev) => ({ ...prev, manualVideoCount: val }));
                                            setGenForm((prev) => ({ ...prev, videoCount: val }));
                                        }} />
                                    </label>
                                    <label>Override rate / video (₹)
                                        <input type="number" min="0" placeholder="Use quoted project amounts" value={genForm.ratePerVideo} onChange={(e) => {
                                            const val = e.target.value;
                                            setBillingCfg((prev) => ({ ...prev, ratePerVideo: val || 0 }));
                                            setGenForm((prev) => ({ ...prev, ratePerVideo: val }));
                                        }} />
                                    </label>
                                    <label>Invoice # (optional)
                                        <input placeholder="Auto e.g. INV-202612-001" value={genForm.invoiceNumber} onChange={(e) => setGenForm((prev) => ({ ...prev, invoiceNumber: e.target.value }))} />
                                    </label>
                                    <label>Tax %
                                        <input type="number" min="0" max="100" step="0.5" value={genForm.taxPercent} onChange={(e) => setGenForm((prev) => ({ ...prev, taxPercent: e.target.value }))} />
                                    </label>
                                </div>
                                <label>Invoice notes (optional)
                                    <textarea rows="2" placeholder="Payment instructions or UPI ID..." value={genForm.notes} onChange={(e) => setGenForm((prev) => ({ ...prev, notes: e.target.value }))} />
                                </label>
                                <button type="submit" className="secondary compact" disabled={savingCfg}>{savingCfg ? 'Saving…' : 'Save default overrides'}</button>
                            </form>
                        </details>

                        <div className="settings-actions">
                            <button type="button" className="secondary" disabled={submittingInv} onClick={() => generateInvoice(false)}>Save Draft</button>
                            <button type="button" className="primary" disabled={submittingInv} onClick={() => generateInvoice(true)}>
                                {submittingInv ? 'Sending…' : 'Send Invoice to Client →'}
                            </button>
                        </div>
                    </div>
                </div>

                <aside className="invoice-preview-col">
                    <div className="invoice-preview-paper invoice-pdf-preview-card">
                        <div className="invoice-paper-head">
                            <div>
                                <p className="eyebrow">LIVE INVOICE PDF PREVIEW</p>
                                <strong>{sampleTemplate ? sampleTemplate.name : 'Befhue Standard Invoice'}</strong>
                            </div>
                            <div className="invoice-paper-meta">
                                <span>{preview?.videoCount ?? 0} video(s)</span>
                                <small>{money(preview?.totalAmount || 0)}</small>
                            </div>
                        </div>
                        {pdfPreviewUrl ? (
                            <iframe className="invoice-pdf-frame" src={`${pdfPreviewUrl}#toolbar=0&navpanes=0`} title="Live filled sample invoice PDF preview" />
                        ) : (
                            <div className="empty">{loadingPdfPreview ? 'Rendering Befhue PDF preview…' : 'Preparing PDF preview…'}</div>
                        )}
                        <div className="invoice-paper-actions">
                            {pdfPreviewUrl && (
                                <a className="secondary compact" href={pdfPreviewUrl} download={`Invoice-${genForm.invoiceNumber || 'Draft'}.pdf`} style={{ textDecoration: 'none' }}>⬇ Download Draft PDF</a>
                            )}
                            <small>{loadingPdfPreview ? 'Updating PDF with latest edits…' : 'Client receives this exact filled PDF when emailed.'}</small>
                        </div>
                    </div>
                </aside>
            </div>
            </>
        )}

        <section className="admin-accounts-panel">
            <div className="admin-accounts-head">
                <div>
                    <p className="eyebrow">INVOICE HISTORY</p>
                    <h2>Generated invoices ({invoices.length})</h2>
                </div>
            </div>
            <div className="table-card">
                <table>
                    <thead><tr><th>Invoice #</th><th>Client</th><th>Period</th><th>Videos</th><th>Rate / Video</th><th>Total</th><th>Status</th><th>Actions</th></tr></thead>
                    <tbody>
                        {invoices.length === 0 ? (
                            <tr><td colSpan="8" className="table-empty-cell">No invoices generated yet. Use the Invoice Generator above or Auto-Billing Check.</td></tr>
                        ) : invoices.map((inv) => (
                            <tr key={inv._id}>
                                <td><strong>{inv.invoiceNumber}</strong><small>{inv.autoGenerated ? '⚡ Auto-sent' : 'Manual'}</small></td>
                                <td><strong>{inv.clientName}</strong><small>{inv.clientEmail}</small></td>
                                <td>{formatDeadline(inv.periodStart).split(',')[0]} – {formatDeadline(inv.periodEnd).split(',')[0]}</td>
                                <td>{inv.videoCount}</td>
                                <td>{inv.ratePerVideo > 0 ? money(inv.ratePerVideo) : 'Per project'}</td>
                                <td><strong>{money(inv.totalAmount)}</strong></td>
                                <td><span className={`status ${inv.status === 'Paid' ? 'completed' : inv.status === 'Sent' ? 'admin-approved' : 'submitted'}`}>{inv.status}</span></td>
                                <td>
                                    <div className="table-actions">
                                        <button type="button" className="secondary compact" onClick={() => setPreviewModalInvoice(inv)}>View</button>
                                        <button type="button" className="secondary compact" onClick={() => downloadInvoicePdf(inv, false)}>PDF</button>
                                        <button type="button" className="secondary compact" disabled={sendingId === inv._id} onClick={() => resendInvoice(inv)}>
                                            {sendingId === inv._id ? 'Sending…' : inv.sentAt ? 'Resend' : 'Send Mail'}
                                        </button>
                                        {inv.status !== 'Paid' && (
                                            <button type="button" className="primary compact" onClick={() => markInvoiceStatus(inv, 'Paid')}>Mark Paid</button>
                                        )}
                                    </div>
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </section>

        {previewModalInvoice && (
            <div className="payout-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) setPreviewModalInvoice(null); }}>
                <section className="payout-dialog invoice-modal-dialog" role="dialog" aria-modal="true">
                    <div className="payout-dialog-heading">
                        <div>
                            <p className="eyebrow">INVOICE RECEIPT</p>
                            <h2>{previewModalInvoice.invoiceNumber} — {previewModalInvoice.clientName}</h2>
                        </div>
                        <button type="button" className="payout-close" onClick={() => setPreviewModalInvoice(null)}>×</button>
                    </div>
                    <div className="invoice-billed-box">
                        <div>
                            <small>CLIENT</small>
                            <strong>{previewModalInvoice.clientName}</strong>
                            <p>{previewModalInvoice.clientEmail}</p>
                        </div>
                        <div className="invoice-summary-pills">
                            <span>{previewModalInvoice.videoCount} video(s)</span>
                            <span>{money(previewModalInvoice.totalAmount)}</span>
                        </div>
                    </div>
                    <div className="invoice-items-table">
                        <table>
                            <thead><tr><th>Video / Project</th><th>Given Date</th><th>Status</th><th>Amount</th></tr></thead>
                            <tbody>
                                {(previewModalInvoice.items || []).map((it, idx) => (
                                    <tr key={idx}>
                                        <td>{idx + 1}. {it.name}</td>
                                        <td>{formatDeadline(it.givenAt || it.deliveredAt).split(',')[0]}</td>
                                        <td>{statusLabel(it.status)}</td>
                                        <td>{money(it.amount)}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                    <div className="payout-dialog-actions">
                        <button type="button" className="secondary" onClick={() => downloadInvoicePdf(previewModalInvoice, false)}>⬇ Download PDF</button>
                        <button type="button" className="secondary" onClick={() => window.print()}>🖨 Print</button>
                        <button type="button" className="primary" onClick={() => setPreviewModalInvoice(null)}>Close</button>
                    </div>
                </section>
            </div>
        )}
    </>;
}

function ProjectManagerView({ onBusy, page, user, onUserUpdate, onNavigate }) {
    const [projects, setProjects] = useState([]);
    const [submissions, setSubmissions] = useState([]);
    const [clientReviews, setClientReviews] = useState([]);
    const [editors, setEditors] = useState([]);
    const [clientPayments, setClientPayments] = useState([]);
    const [managingClientPaymentId, setManagingClientPaymentId] = useState('');
    const [paymentScreenshotPreview, setPaymentScreenshotPreview] = useState(null);
    const [editorRateDrafts, setEditorRateDrafts] = useState({});
    const [savingRateId, setSavingRateId] = useState('');
    const [assigningProjectId, setAssigningProjectId] = useState('');
    const [pmClients, setPmClients] = useState([]);
    const [boardClients, setBoardClients] = useState([]);
    const [editorSelections, setEditorSelections] = useState({});
    const [clientSelections, setClientSelections] = useState({});
    const [savingClientId, setSavingClientId] = useState(null);
    const [savingEditorId, setSavingEditorId] = useState(null);
    const [expandedAssignKey, setExpandedAssignKey] = useState('');
    const [selectedBoardKey, setSelectedBoardKey] = useState('');
    const [editingTargetId, setEditingTargetId] = useState('');
    const [targetDraft, setTargetDraft] = useState('');
    const [savingTargetId, setSavingTargetId] = useState('');
    const [pmNotice, setPmNotice] = useState('');
    const [dashboard, setDashboard] = useState(null);
    const [showForm, setShowForm] = useState(false);
    const [editingProjectId, setEditingProjectId] = useState(null);
    const [form, setForm] = useState({ clientId: '', name: '', clientName: '', footageLink: '', referenceLink: '', amount: '', description: '', deadline: '' });
    const [error, setError] = useState('');
    const [selectedEditor, setSelectedEditor] = useState(null);
    const [chatProject, setChatProject] = useState(null);
    const [reworkTarget, setReworkTarget] = useState(null);
    const [reworkComment, setReworkComment] = useState('');
    const [reworkDeadline, setReworkDeadline] = useState('');
    const [reworkSubmitting, setReworkSubmitting] = useState(false);
    const [liveTime, setLiveTime] = useState(() => new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }));
    const failCountRef = useRef(0);

    useEffect(() => {
        const clock = window.setInterval(() => setLiveTime(new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })), 1000);
        return () => window.clearInterval(clock);
    }, []);

    const load = async (silent = false) => {
        try {
            const [p, s, cr, ed, cls, allCls, dash, cp] = await Promise.all([
                api('/api/projects'),
                api('/api/submissions'),
                api('/api/admin/client-reviews'),
                api('/api/admin/editors'),
                api('/api/pm/clients'),
                api('/api/pm/client-boards'),
                api('/api/admin/dashboard'),
                api('/api/admin/client-payments')
            ]);
            failCountRef.current = 0;
            setProjects(p);
            setSubmissions(s);
            setClientReviews(cr);
            setEditors(ed);
            setClientPayments(Array.isArray(cp) ? cp : []);
            setEditorRateDrafts((prev) => {
                const next = { ...prev };
                for (const edItem of ed) {
                    if (savingRateId !== edItem._id && next[edItem._id] === undefined) {
                        next[edItem._id] = edItem.ratePerVideo ? String(edItem.ratePerVideo) : '';
                    }
                }
                return next;
            });
            setPmClients(cls);
            setBoardClients(allCls);
            const knownClients = allCls.length > 0 ? allCls : cls;
            setEditorSelections((prev) => {
                const next = { ...prev };
                for (const c of knownClients) {
                    if (savingClientId !== c._id && !next[c._id]) {
                        next[c._id] = (c.assignedEditors || []).map((e) => String(e._id || e));
                    }
                }
                return next;
            });
            setClientSelections((prev) => {
                const next = { ...prev };
                for (const edItem of ed) {
                    if (savingEditorId !== edItem._id && !next[edItem._id]) {
                        next[edItem._id] = cls
                            .filter((c) => (c.assignedEditors || []).some((e) => String(e._id || e) === String(edItem._id)))
                            .map((c) => String(c._id));
                    }
                }
                return next;
            });
            setDashboard(dash);
            setError('');
        } catch (e) {
            failCountRef.current += 1;
            if (!silent || failCountRef.current >= 2) setError(e.message);
        }
    };
    const loadRef = useRef(load);
    loadRef.current = load;
    useEffect(() => {
        const timer = window.setInterval(() => loadRef.current(true), 5000);
        return () => window.clearInterval(timer);
    }, []);
    useEffect(() => {
        setError('');
        loadRef.current(false);
    }, [page]);

    const saveProject = async (event) => {
        event.preventDefault();
        if (!editingProjectId) return;
        onBusy(true);
        try {
            const payload = {
                ...form,
                amount: Number(form.amount),
                deadline: new Date(form.deadline).toISOString()
            };
            await api(`/api/projects/${editingProjectId}`, { method: 'PATCH', body: JSON.stringify(payload) });
            setShowForm(false);
            setEditingProjectId(null);
            setForm({ clientId: '', name: '', clientName: '', footageLink: '', referenceLink: '', amount: '', description: '', deadline: '' });
            await load();
        } catch (e) { setError(e.message); }
        finally { onBusy(false); }
    };

    const editProject = (project) => {
        setEditingProjectId(project._id);
        setForm({
            clientId: project.createdBy?._id || project.createdBy || '',
            name: project.name || '',
            clientName: project.clientName || '',
            footageLink: project.footageLink || '',
            referenceLink: project.referenceLink || '',
            amount: String(project.amount || ''),
            description: project.description || '',
            deadline: toLocalDateTimeInput(project.deadline)
        });
        setShowForm(true);
    };

    const deleteProject = async (project) => {
        if (!window.confirm(`Delete ${project.name}?`)) return;
        onBusy(true);
        try { await api(`/api/projects/${project._id}`, { method: 'DELETE', body: '{}' }); await load(); }
        catch (e) { setError(e.message); }
        finally { onBusy(false); }
    };

    const review = async (submission, action) => {
        if (action === 'revision') {
            setReworkComment('');
            setReworkDeadline(toLocalDateTimeInput(submission.project?.deadline));
            setReworkTarget(submission);
            return;
        }
        try {
            await api(`/api/submissions/${submission._id}/review`, { method: 'PATCH', body: JSON.stringify({ action }) });
            await load();
        } catch (e) { setError(e.message); }
    };

    const submitRework = async (event) => {
        event.preventDefault();
        if (!reworkTarget || !reworkComment.trim()) return;
        setReworkSubmitting(true);
        try {
            await api(`/api/submissions/${reworkTarget._id}/review`, {
                method: 'PATCH',
                body: JSON.stringify({
                    action: 'revision',
                    comment: reworkComment.trim(),
                    ...(reworkDeadline ? { deadline: new Date(reworkDeadline).toISOString() } : {})
                })
            });
            setReworkTarget(null);
            await load();
        } catch (e) { setError(e.message); }
        finally { setReworkSubmitting(false); }
    };

    const approveClient = async (submission) => {
        try {
            await api(`/api/projects/${submission.project._id}/client-approve`, { method: 'POST', body: '{}' });
            await load();
        } catch (e) { setError(e.message); }
    };

    const toggleClientEditor = (clientId, editorId) => {
        setEditorSelections((prev) => {
            const current = prev[clientId] || [];
            const exists = current.includes(editorId);
            return {
                ...prev,
                [clientId]: exists ? current.filter((id) => id !== editorId) : [...current, editorId]
            };
        });
    };

    const saveClientEditors = async (clientItem) => {
        const selected = editorSelections[clientItem._id] || [];
        setSavingClientId(clientItem._id);
        setError('');
        setPmNotice('');
        try {
            const updated = await api(`/api/pm/clients/${clientItem._id}/editors`, {
                method: 'PATCH',
                body: JSON.stringify({ editorIds: selected })
            });
            setPmClients((prev) => prev.map((c) => c._id === updated._id ? updated : c));
            setBoardClients((prev) => {
                const nextClients = prev.map((c) => c._id === updated._id ? updated : c);
                setClientSelections(() => {
                    const map = {};
                    for (const edItem of editors) {
                        map[edItem._id] = nextClients
                            .filter((c) => (c.assignedEditors || []).some((e) => String(e._id || e) === String(edItem._id)))
                            .map((c) => String(c._id));
                    }
                    return map;
                });
                return nextClients;
            });
            setEditorSelections((prev) => ({
                ...prev,
                [updated._id]: (updated.assignedEditors || []).map((e) => String(e._id || e))
            }));
            setExpandedAssignKey('');
            const names = (updated.assignedEditors || []).map((e) => e.name).join(', ');
            const isSinglePermanent = (updated.assignedEditors || []).length === 1;
            setPmNotice(names
                ? isSinglePermanent
                    ? `${names} is now the permanent editor for ${updated.name}. All current & future projects from ${updated.name} auto-assign directly to ${names}.`
                    : `Assigned permanent editors (${names}) to ${updated.name}. Uploaded projects from ${updated.name} now route directly to them.`
                : `Cleared permanent editor assignment for ${updated.name}.`);
            await load(true);
        } catch (e) {
            setError(e.message);
        } finally {
            setSavingClientId(null);
        }
    };

    const saveMonthlyTarget = async (clientItem) => {
        const parsed = Number(targetDraft);
        if (!Number.isFinite(parsed) || parsed < 0) {
            setError('Enter a valid monthly video count (0 or more).');
            return;
        }
        setSavingTargetId(clientItem._id);
        setError('');
        try {
            const updated = await api(`/api/pm/clients/${clientItem._id}/monthly-target`, {
                method: 'PATCH',
                body: JSON.stringify({ monthlyVideoTarget: Math.round(parsed) })
            });
            setBoardClients((prev) => prev.map((c) => c._id === updated._id ? updated : c));
            setPmClients((prev) => prev.map((c) => c._id === updated._id ? updated : c));
            setEditingTargetId('');
            setPmNotice(`Updated ${updated.name}'s monthly video target to ${updated.monthlyVideoTarget}.`);
        } catch (e) {
            setError(e.message);
        } finally {
            setSavingTargetId('');
        }
    };

    const currentIstMonthKey = (() => {
        const istMs = Date.now() + 330 * 60 * 1000;
        return new Date(istMs).toISOString().slice(0, 7);
    })();
    const toIstMonthKey = (value) => {
        const ms = new Date(value || Date.now()).getTime() + 330 * 60 * 1000;
        return new Date(ms).toISOString().slice(0, 7);
    };

    const pmBoardCards = (() => {
        const sourceClients = boardClients.length > 0 ? boardClients : pmClients;
        const clientIdSet = new Set(sourceClients.map((c) => String(c._id)));
        const cards = [];
        const matchedProjectIds = new Set();

        for (const clientItem of sourceClients) {
            const cid = String(clientItem._id);
            const normalizedName = (clientItem.name || '').trim().toLowerCase();
            const clientProjects = projects.filter((p) => {
                const creatorId = String(p.createdBy?._id || p.createdBy || '');
                if (creatorId === cid) return true;
                return !clientIdSet.has(creatorId) && (p.clientName || '').trim().toLowerCase() === normalizedName;
            });
            clientProjects.forEach((p) => matchedProjectIds.add(p._id));

            const monthProjects = clientProjects.filter((p) => toIstMonthKey(p.createdAt) === currentIstMonthKey);
            const targetCount = Number(clientItem.monthlyVideoTarget || 0);
            const perMonth = targetCount > 0 ? targetCount : monthProjects.length;
            const completedCount = monthProjects.filter((p) => p.status === 'Completed').length;
            const inReviewCount = monthProjects.filter((p) => ['Submitted', 'Admin Approved'].includes(p.status)).length;
            const balanceCount = Math.max(0, perMonth - completedCount);

            const selectedIds = editorSelections[cid] || (clientItem.assignedEditors || []).map((e) => String(e._id || e));
            const assignedNames = (clientItem.assignedEditors && clientItem.assignedEditors.length > 0)
                ? clientItem.assignedEditors.map((e) => e.name).filter(Boolean)
                : editors.filter((ed) => selectedIds.includes(String(ed._id))).map((ed) => ed.name);

            cards.push({
                key: `client:${cid}`,
                clientUser: clientItem,
                clientName: clientItem.name,
                subtitle: clientItem.email,
                managerName: clientItem.assignedManager?.name || '',
                assignedEditorNames: assignedNames,
                needsEditorAssignment: (clientItem.assignedEditors || []).length === 0,
                perMonth,
                hasCustomTarget: targetCount > 0,
                completedCount,
                inReviewCount,
                balanceCount,
                projects: clientProjects
            });
        }

        const unmatchedGroups = new Map();
        for (const p of projects) {
            if (matchedProjectIds.has(p._id)) continue;
            const label = (p.clientName || 'Walk-in Client').trim() || 'Walk-in Client';
            const groupKey = `name:${label.toLowerCase()}`;
            if (!unmatchedGroups.has(groupKey)) unmatchedGroups.set(groupKey, { label, projects: [] });
            unmatchedGroups.get(groupKey).projects.push(p);
        }

        for (const [groupKey, group] of unmatchedGroups.entries()) {
            const monthProjects = group.projects.filter((p) => toIstMonthKey(p.createdAt) === currentIstMonthKey);
            const perMonth = monthProjects.length;
            const completedCount = monthProjects.filter((p) => p.status === 'Completed').length;
            const inReviewCount = monthProjects.filter((p) => ['Submitted', 'Admin Approved'].includes(p.status)).length;
            const balanceCount = Math.max(0, perMonth - completedCount);

            const editorNamesSet = new Set();
            for (const p of group.projects) {
                if (p.assignedEditor?.name) editorNamesSet.add(p.assignedEditor.name);
                if (Array.isArray(p.eligibleEditors)) {
                    for (const ed of p.eligibleEditors) {
                        if (ed?.name) editorNamesSet.add(ed.name);
                    }
                }
            }
            const assignedNames = [...editorNamesSet];
            cards.push({
                key: groupKey,
                clientUser: null,
                clientName: group.label,
                subtitle: 'Project client',
                managerName: '',
                assignedEditorNames: assignedNames,
                needsEditorAssignment: assignedNames.length === 0,
                perMonth,
                hasCustomTarget: false,
                completedCount,
                inReviewCount,
                balanceCount,
                projects: group.projects
            });
        }

        return cards.sort((a, b) => {
            if (a.needsEditorAssignment !== b.needsEditorAssignment) {
                return a.needsEditorAssignment ? -1 : 1;
            }
            return b.projects.length - a.projects.length || a.clientName.localeCompare(b.clientName);
        });
    })();

    const selectedBoardCard = pmBoardCards.find((c) => c.key === selectedBoardKey) || null;
    const visibleProjects = selectedBoardCard ? selectedBoardCard.projects : projects;

    const renderPmClientSquareGrid = (compact = false) => (
        pmBoardCards.length === 0 ? (
            <div className="empty">No clients or projects added yet.</div>
        ) : (
            <div className="pm-client-square-grid">
                {pmBoardCards.map((card) => {
                    const isExpanded = expandedAssignKey === card.key;
                    const isSelected = selectedBoardKey === card.key;
                    const chosenIds = card.clientUser
                        ? (editorSelections[card.clientUser._id] || (card.clientUser.assignedEditors || []).map((e) => String(e._id || e)))
                        : [];
                    return (
                        <article
                            key={card.key}
                            className={`pm-client-square-card ${card.needsEditorAssignment ? 'is-priority' : 'is-assigned'} ${isSelected ? 'is-selected' : ''}`}
                        >
                            <div className="pm-square-head">
                                <span className={`pm-square-status ${card.needsEditorAssignment ? 'is-priority' : 'is-assigned'}`}>
                                    {card.needsEditorAssignment ? '⚡ Assign permanent editor · Priority' : '✓ Permanent editor'}
                                </span>
                                <small className="pm-square-proj-pill">{card.projects.length} project{card.projects.length === 1 ? '' : 's'}</small>
                            </div>

                            <div className="pm-square-identity">
                                <h3>{card.clientName}</h3>
                                <p>{card.subtitle}{card.managerName ? ` · Mgr: ${card.managerName}` : ''}</p>
                            </div>

                            <div className="pm-square-editors">
                                <span className="pm-square-label">Permanent editor(s)</span>
                                {card.assignedEditorNames.length > 0 ? (
                                    <div className="pm-square-editor-tags">
                                        {card.assignedEditorNames.map((name) => (
                                            <span key={name} className="pm-editor-tag">{name}</span>
                                        ))}
                                    </div>
                                ) : (
                                    <strong className="pm-unassigned-note">Needs permanent editor</strong>
                                )}
                            </div>

                            <div className="pm-video-counts" aria-label="Monthly video counts">
                                <div className="pm-video-stat">
                                    <small>Per Month</small>
                                    {card.clientUser && editingTargetId === card.clientUser._id ? (
                                        <div className="pm-target-inline">
                                            <input
                                                type="number"
                                                min="0"
                                                value={targetDraft}
                                                onChange={(e) => setTargetDraft(e.target.value)}
                                                aria-label="Videos per month"
                                            />
                                            <button type="button" className="primary compact" disabled={savingTargetId === card.clientUser._id} onClick={() => saveMonthlyTarget(card.clientUser)}>✓</button>
                                            <button type="button" className="secondary compact" onClick={() => setEditingTargetId('')}>×</button>
                                        </div>
                                    ) : (
                                        <strong>
                                            {card.perMonth}
                                            {card.clientUser && (
                                                <button
                                                    type="button"
                                                    className="pm-target-edit-btn"
                                                    title="Set videos per month"
                                                    onClick={() => {
                                                        setEditingTargetId(card.clientUser._id);
                                                        setTargetDraft(String(card.clientUser.monthlyVideoTarget || card.perMonth || 0));
                                                    }}
                                                >✎</button>
                                            )}
                                        </strong>
                                    )}
                                </div>
                                <div className="pm-video-stat is-sent">
                                    <small>Completed</small>
                                    <strong>{card.completedCount}</strong>
                                    {card.inReviewCount > 0 && <em className="pm-review-hint">+{card.inReviewCount} review</em>}
                                </div>
                                <div className="pm-video-stat is-balance">
                                    <small>Balance</small>
                                    <strong>{card.balanceCount}</strong>
                                </div>
                            </div>

                            {isExpanded && card.clientUser && (
                                <div className="pm-square-assign-box">
                                    {editors.filter((ed) => ed.active).length === 0 ? (
                                        <small className="voice-hint">No active editors available.</small>
                                    ) : (
                                        <div className="pm-editor-chips">
                                            {editors.filter((ed) => ed.active).map((ed) => {
                                                const checked = chosenIds.includes(String(ed._id));
                                                return (
                                                    <button
                                                        key={ed._id}
                                                        type="button"
                                                        className={`pm-editor-chip ${checked ? 'active' : ''}`}
                                                        aria-pressed={checked}
                                                        disabled={savingClientId === card.clientUser._id}
                                                        onClick={() => toggleClientEditor(card.clientUser._id, String(ed._id))}
                                                    >
                                                        <span>{checked ? '✓' : '+'}</span>
                                                        <em>{ed.name}</em>
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    )}
                                    <div className="pm-square-assign-actions">
                                        <button type="button" className="secondary compact" onClick={() => setExpandedAssignKey('')}>Cancel</button>
                                        <button type="button" className="primary compact" disabled={savingClientId === card.clientUser._id} onClick={() => saveClientEditors(card.clientUser)}>
                                            {savingClientId === card.clientUser._id ? 'Saving…' : 'Save editors ✓'}
                                        </button>
                                    </div>
                                </div>
                            )}

                            <div className="pm-square-footer">
                                {card.clientUser ? (
                                    <button
                                        type="button"
                                        className={card.needsEditorAssignment ? 'primary compact' : 'secondary compact'}
                                        onClick={() => setExpandedAssignKey(isExpanded ? '' : card.key)}
                                    >
                                        {isExpanded ? 'Hide editors' : card.needsEditorAssignment ? '+ Assign editor' : '✎ Change editors'}
                                    </button>
                                ) : (
                                    <button
                                        type="button"
                                        className="secondary compact"
                                        onClick={() => onNavigate('editors')}
                                    >
                                        Assign via Editors →
                                    </button>
                                )}
                                <button
                                    type="button"
                                    className="secondary compact"
                                    onClick={() => {
                                        if (compact) {
                                            setSelectedBoardKey(card.key);
                                            onNavigate('projects');
                                        } else {
                                            setSelectedBoardKey(isSelected ? '' : card.key);
                                        }
                                    }}
                                >
                                    {!compact && isSelected ? 'Show all' : `Projects (${card.projects.length})`}
                                </button>
                            </div>
                        </article>
                    );
                })}
            </div>
        )
    );

    const toggleEditorClient = (editorId, clientId) => {
        setClientSelections((prev) => {
            const current = prev[editorId] || [];
            const exists = current.includes(clientId);
            return {
                ...prev,
                [editorId]: exists ? current.filter((id) => id !== clientId) : [...current, clientId]
            };
        });
    };

    const saveEditorClients = async (editorItem) => {
        const selectedClients = clientSelections[editorItem._id] || [];
        setSavingEditorId(editorItem._id);
        setError('');
        setPmNotice('');
        try {
            const res = await api(`/api/pm/editors/${editorItem._id}/clients`, {
                method: 'PATCH',
                body: JSON.stringify({ clientIds: selectedClients })
            });
            const nextClients = Array.isArray(res.clients) ? res.clients : pmClients;
            setPmClients(nextClients);
            setEditorSelections(() => {
                const map = {};
                for (const c of nextClients) {
                    map[c._id] = (c.assignedEditors || []).map((e) => String(e._id || e));
                }
                return map;
            });
            setClientSelections((prev) => ({
                ...prev,
                [editorItem._id]: nextClients
                    .filter((c) => (c.assignedEditors || []).some((e) => String(e._id || e) === String(editorItem._id)))
                    .map((c) => String(c._id))
            }));
            const clientNames = nextClients
                .filter((c) => (c.assignedEditors || []).some((e) => String(e._id || e) === String(editorItem._id)))
                .map((c) => c.name)
                .join(', ');
            setPmNotice(clientNames
                ? `Assigned client(s) ${clientNames} to ${editorItem.name}. ${editorItem.name} will now only see projects from their assigned client(s).`
                : `Cleared assigned clients for ${editorItem.name}.`);
            await load(true);
        } catch (e) {
            setError(e.message);
        } finally {
            setSavingEditorId(null);
        }
    };

    const updateClientPaymentStatus = async (cp, nextStatus) => {
        setManagingClientPaymentId(cp._id);
        setError('');
        try {
            const updated = await api(`/api/admin/client-payments/${cp._id}`, {
                method: 'PATCH',
                body: JSON.stringify({ status: nextStatus })
            });
            setClientPayments((prev) => prev.map((item) => item._id === updated._id ? updated : item));
            setPmNotice(`Updated ${cp.client?.name || 'client'} payment status to ${nextStatus}.`);
        } catch (e) { setError(e.message); }
        finally { setManagingClientPaymentId(''); }
    };

    const saveEditorRate = async (editorItem) => {
        const parsed = Number(editorRateDrafts[editorItem._id] || 0);
        if (!Number.isFinite(parsed) || parsed < 0) {
            setError('Enter a valid per-video pay rate (0 or more).');
            return;
        }
        setSavingRateId(editorItem._id);
        setError('');
        setPmNotice('');
        try {
            const updated = await api(`/api/pm/editors/${editorItem._id}/rate`, {
                method: 'PATCH',
                body: JSON.stringify({ ratePerVideo: Math.round(parsed) })
            });
            setEditors((prev) => prev.map((ed) => ed._id === updated._id ? { ...ed, ratePerVideo: updated.ratePerVideo } : ed));
            setEditorRateDrafts((prev) => ({ ...prev, [editorItem._id]: updated.ratePerVideo ? String(updated.ratePerVideo) : '' }));
            setPmNotice(`Saved pay rate for ${updated.name}: ${money(updated.ratePerVideo)} per video.`);
        } catch (e) { setError(e.message); }
        finally { setSavingRateId(''); }
    };

    const assignProjectEditor = async (project, editorId) => {
        setAssigningProjectId(project._id);
        setError('');
        setPmNotice('');
        try {
            const updated = await api(`/api/projects/${project._id}/assign-editor`, {
                method: 'PATCH',
                body: JSON.stringify({ editorId: editorId || '' })
            });
            setProjects((prev) => prev.map((p) => p._id === updated._id ? updated : p));
            setPmNotice(updated.assignedEditor?.name
                ? `Assigned "${updated.name}" to ${updated.assignedEditor.name}.`
                : `Unassigned "${updated.name}" — awaiting editor assignment.`);
        } catch (e) { setError(e.message); }
        finally { setAssigningProjectId(''); }
    };

    const unassignedProjects = projects.filter((p) => !p.assignedEditor);
    const orderedVisibleProjects = [...visibleProjects].sort((a, b) => {
        if (!a.assignedEditor !== !b.assignedEditor) return !a.assignedEditor ? -1 : 1;
        return new Date(b.createdAt) - new Date(a.createdAt);
    });

    return <>
        {error && <div className="alert page-alert">{error}</div>}
        {pmNotice && <div className="login-notice page-alert admin-notice-banner" role="status"><span>✓ {pmNotice}</span><button type="button" className="notice-dismiss" aria-label="Dismiss notice" onClick={() => setPmNotice('')}>×</button></div>}
        {page === 'dashboard' && <>
            <Header title={`${getTimeGreeting()}, ${user?.name || 'Project Manager'}`} subtitle="Project Manager workspace — oversee all client projects, assign editors, and track reviews." action={<div className="dashboard-actions"><span className="live-clock">◷ {liveTime}</span></div>} />
            <MonthlyDashboardPanel role="project_manager" />
            {unassignedProjects.length > 0 && (
                <section className="admin-accounts-panel">
                    <div className="admin-accounts-head">
                        <div>
                            <p className="eyebrow">NEW CLIENT UPLOADS · NEEDS EDITOR</p>
                            <h2>Assign Editor ({unassignedProjects.length})</h2>
                        </div>
                        <button type="button" className="secondary compact" onClick={() => onNavigate('projects')}>Open Projects table →</button>
                    </div>
                    <div className="table-card">
                        <table>
                            <thead><tr><th>Project</th><th>Client</th><th>Amount</th><th>Deadline</th><th>Assign Editor</th></tr></thead>
                            <tbody>
                                {unassignedProjects.map((project) => (
                                    <tr key={project._id}>
                                        <td><strong>{project.name}</strong><small>{project.description}</small></td>
                                        <td>{project.clientName}</td>
                                        <td><strong>{money(project.amount)}</strong></td>
                                        <td>{formatDeadline(project.deadline)}</td>
                                        <td>
                                            <select
                                                className="manager-assign-select"
                                                value={project.assignedEditor?._id || ''}
                                                disabled={assigningProjectId === project._id}
                                                onChange={(e) => assignProjectEditor(project, e.target.value)}
                                            >
                                                <option value="">Select editor…</option>
                                                {editors.filter((ed) => ed.active).map((ed) => (
                                                    <option key={ed._id} value={ed._id}>{ed.name} ({ed.roleType || 'Editor'})</option>
                                                ))}
                                            </select>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </section>
            )}
            <div className="dashboard-live-grid">
                <section className="live-panel">
                    <div className="live-panel-head"><div><p className="eyebrow">LIVE OPERATIONS</p><h2>Pipeline status</h2></div><span className="live-indicator"><i></i> Live</span></div>
                    <div className="live-timeline">
                        <div className="timeline-item"><span className="timeline-icon">◆</span><div><strong>Awaiting editor assignment</strong><p>{unassignedProjects.length} uploaded by client(s)</p></div><small>{unassignedProjects.length}</small></div>
                        <div className="timeline-item"><span className="timeline-icon">▶</span><div><strong>Active edits</strong><p>{projects.filter((project) => ['In Progress', 'Revision Requested'].includes(project.status)).length} currently with editors</p></div><small>{projects.filter((project) => ['In Progress', 'Revision Requested'].includes(project.status)).length}</small></div>
                        <div className="timeline-item"><span className="timeline-icon">★</span><div><strong>Client editor reviews</strong><p>{clientReviews.length} review(s) submitted by clients</p></div><small>{clientReviews.length}</small></div>
                        <button type="button" className="timeline-item timeline-item-btn" onClick={() => onNavigate('payments')}><span className="timeline-icon">₹</span><div><strong>Client payments</strong><p>{clientPayments.length} payment(s) · {money(clientPayments.filter((cp) => cp.status === 'Paid').reduce((sum, cp) => sum + (cp.amount || 0), 0))} paid</p></div><small>{clientPayments.length}</small></button>
                    </div>
                </section>
            </div>
            <section className="admin-accounts-panel">
                <div className="admin-accounts-head">
                    <div>
                        <p className="eyebrow">CLIENTS &amp; MONTHLY VIDEO TRACKER</p>
                        <h2>All client projects ({pmBoardCards.length})</h2>
                    </div>
                    <button type="button" className="secondary compact" onClick={() => onNavigate('projects')}>Open Projects board →</button>
                </div>
                {renderPmClientSquareGrid(true)}
            </section>
        </>}
        {page === 'clients' && <>
            <Header title="Assigned clients" subtitle="Select one or more Editors for each Client. Projects uploaded by a Client go directly to their assigned Editors." />
            {pmClients.length === 0 ? (
                <div className="empty wallet-empty-card">
                    <strong>No clients assigned to you yet</strong>
                    <p>When Admin creates a Client and assigns you as their Project Manager, that Client will appear here.</p>
                </div>
            ) : (
                <div className="editor-grid">
                    {pmClients.map((clientItem) => {
                        const chosenIds = editorSelections[clientItem._id] || (clientItem.assignedEditors || []).map((e) => String(e._id || e));
                        const clientProjectsCount = projects.filter((p) => String(p.createdBy?._id || p.createdBy) === String(clientItem._id)).length;
                        return (
                            <article className={`editor-profile-card ${clientItem.active ? 'is-active' : 'is-inactive'}`} key={clientItem._id}>
                                <div className="editor-card-head">
                                    <div className="editor-card-identity">
                                        <div className="avatar editor-card-avatar">{clientItem.name?.charAt(0)?.toUpperCase() || 'C'}</div>
                                        <div className="editor-card-meta">
                                            <h3>{clientItem.name}</h3>
                                            <p>Client · {clientItem.email}{clientItem.assignedManager?.name ? ` · Mgr: ${clientItem.assignedManager.name}` : ''}</p>
                                        </div>
                                    </div>
                                    <span className={`editor-status ${clientItem.active ? 'active' : 'inactive'}`}>
                                        <i></i> {chosenIds.length} editor{chosenIds.length === 1 ? '' : 's'}
                                    </span>
                                </div>
                                <div className="pm-editor-picker">
                                    <span className="pm-picker-label">Assign Editors ({chosenIds.length} selected) · {clientProjectsCount} project(s)</span>
                                    {editors.length === 0 ? (
                                        <small className="voice-hint">No editors exist yet. Ask Admin to add Editors.</small>
                                    ) : (
                                        <div className="pm-editor-chips">
                                            {editors.filter((ed) => ed.active).map((ed) => {
                                                const checked = chosenIds.includes(String(ed._id));
                                                return (
                                                    <button
                                                        key={ed._id}
                                                        type="button"
                                                        className={`pm-editor-chip ${checked ? 'active' : ''}`}
                                                        aria-pressed={checked}
                                                        disabled={savingClientId === clientItem._id}
                                                        onClick={() => toggleClientEditor(clientItem._id, String(ed._id))}
                                                    >
                                                        <span>{checked ? '✓' : '+'}</span>
                                                        <em>{ed.name}</em>
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    )}
                                </div>
                                <div className="editor-card-actions">
                                    <button
                                        type="button"
                                        className="primary compact"
                                        disabled={savingClientId === clientItem._id}
                                        onClick={() => saveClientEditors(clientItem)}
                                    >
                                        {savingClientId === clientItem._id ? 'Saving…' : 'Save assigned editors ✓'}
                                    </button>
                                </div>
                            </article>
                        );
                    })}
                </div>
            )}
        </>}
        {page === 'projects' && <>
            <Header title="Projects" subtitle="Clients added by Admin appear here first for permanent editor assignment. Track monthly video count, sent videos, and balance per client." />
            {showForm && editingProjectId && <form className="project-form" onSubmit={saveProject}><div className="form-title"><h2>Edit project</h2><button type="button" onClick={() => { setShowForm(false); setEditingProjectId(null); }}>×</button></div><div className="form-grid">
                {[['name', 'Project name'], ['clientName', 'Client name'], ['footageLink', 'Footage link'], ['referenceLink', 'Reference link'], ['amount', 'Quoted amount']].map(([key, label]) => <label key={key}>{label}<input required={key !== 'referenceLink'} type={key === 'amount' ? 'number' : 'text'} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} /></label>)}
                <label>Deadline (Date &amp; Time)<DeadlineDateTimePicker required value={form.deadline} onChange={(val) => setForm({ ...form, deadline: val })} /></label>
                <label className="wide">Description<textarea required value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></label>
            </div><button className="primary">Save changes</button></form>}
            {renderPmClientSquareGrid(false)}
            <section className="admin-accounts-panel">
                <div className="admin-accounts-head">
                    <div>
                        <p className="eyebrow">{selectedBoardCard ? `CLIENT: ${selectedBoardCard.clientName.toUpperCase()}` : 'PROJECT LINEUP'}</p>
                        <h2>{selectedBoardCard ? `${selectedBoardCard.clientName}'s projects (${visibleProjects.length})` : `All projects (${visibleProjects.length})`}</h2>
                    </div>
                    {selectedBoardCard && (
                        <button type="button" className="secondary compact" onClick={() => setSelectedBoardKey('')}>Show all clients</button>
                    )}
                </div>
                <div className="table-card"><table><thead><tr><th>Project</th><th>Client</th><th>Amount</th><th>Assign Editor</th><th>Status</th><th>Deadline</th><th>Actions</th></tr></thead><tbody>{orderedVisibleProjects.length === 0 ? <tr><td colSpan="7" className="table-empty-cell">No projects in this view yet.</td></tr> : orderedVisibleProjects.map((project) => <tr key={project._id}><td><strong>{project.name}</strong><small>{project.assignedEditor?.name || 'Needs editor'}</small></td><td>{project.clientName}</td><td>{money(project.amount)}</td><td><select className="manager-assign-select" value={project.assignedEditor?._id || ''} disabled={assigningProjectId === project._id} onChange={(e) => assignProjectEditor(project, e.target.value)}><option value="">Select editor…</option>{editors.filter((ed) => ed.active).map((ed) => <option key={ed._id} value={ed._id}>{ed.name}</option>)}</select></td><td><span className={`status ${statusClass(project.status)}`}>{statusLabel(project.status)}</span></td><td>{formatDeadline(project.deadline)}</td><td><div className="table-actions">{project.assignedEditor && <button type="button" className="secondary compact action-chat" onClick={() => setChatProject(project)}>💬 Chat</button>}<button type="button" className="secondary compact action-edit" onClick={() => editProject(project)}>✎ Edit</button><button type="button" className="secondary compact action-delete" onClick={() => deleteProject(project)}>🗑 Delete</button></div></td></tr>)}</tbody></table></div>
            </section>
        </>}
        {page === 'review' && <>
            <Header title="Review queue" subtitle="Client ratings and feedback (goods &amp; bads) about editors on delivered videos." />
            {clientReviews.length === 0 ? (
                <div className="empty wallet-empty-card">
                    <strong>No client editor reviews yet</strong>
                    <p>Uploaded editor videos go straight to the Client&apos;s Review queue. Once a Client rates and reviews the editor, it appears here.</p>
                </div>
            ) : (
                <div className="project-grid">{clientReviews.map((item) => (
                    <article className="review-card" key={item._id}>
                        <div className="card-head">
                            <span className="status completed">{item.clientReviewRating ? `${'★'.repeat(item.clientReviewRating)}${'☆'.repeat(5 - item.clientReviewRating)} (${item.clientReviewRating}/5)` : 'Editor Review'}</span>
                            <strong>{money(item.amount)}</strong>
                        </div>
                        <p className="client-name">{item.createdBy?.name || item.clientName || 'Client'}</p>
                        <h3>{item.name || 'Untitled project'}</h3>
                        <div className="review-meta">
                            <span>Editor: <strong>{item.assignedEditor?.name || 'Unassigned'}</strong></span>
                            <small>Reviewed {formatDeadline(item.clientReviewedAt || item.updatedAt)}</small>
                        </div>
                        {(item.clientEditorGoods || item.clientEditorBads) ? (
                            <div className="review-feedback-grid">
                                {item.clientEditorGoods && (
                                    <div className="review-feedback-pill is-goods">
                                        <strong>👍 Editor&apos;s Goods</strong>
                                        <p>{item.clientEditorGoods}</p>
                                    </div>
                                )}
                                {item.clientEditorBads && (
                                    <div className="review-feedback-pill is-bads">
                                        <strong>👎 Editor&apos;s Bads</strong>
                                        <p>{item.clientEditorBads}</p>
                                    </div>
                                )}
                            </div>
                        ) : null}
                        {(item.clientReviewComment || (!item.clientEditorGoods && !item.clientEditorBads)) && (
                            <div className="revision-note client-review-quote">
                                <strong>Client notes:</strong> {item.clientReviewComment || 'Rated without written notes.'}
                            </div>
                        )}
                        {item.videoLink && <a className="video-link" href={item.videoLink} target="_blank" rel="noreferrer">Watch delivered video ↗</a>}
                    </article>
                ))}</div>
            )}
        </>}
        {page === 'editors' && <>
            <Header title="Editors directory" subtitle="Assign clients to each editor. Once assigned, that editor will only see projects posted by their assigned client(s)." />
            <div className="editor-grid">{editors.map((editor) => {
                const editorProjects = projects.filter((project) => project.assignedEditor && String(project.assignedEditor._id || project.assignedEditor) === String(editor._id));
                const activeProjects = editorProjects.filter((project) => project.status !== 'Completed');
                const completedCount = editorProjects.filter((project) => project.status === 'Completed').length;
                const chosenClients = clientSelections[editor._id] || pmClients.filter((c) => (c.assignedEditors || []).some((e) => String(e._id || e) === String(editor._id))).map((c) => String(c._id));
                return <article className={`editor-profile-card ${activeProjects.length > 0 ? 'working-now' : ''} ${editor.active ? 'is-active' : 'is-inactive'}`} key={editor._id}>
                    <div className="editor-card-head">
                        <div className="editor-card-identity">
                            <div className="avatar editor-card-avatar">{editor.name?.charAt(0)?.toUpperCase() || 'E'}</div>
                            <div className="editor-card-meta"><h3>{editor.name}</h3><p>{editor.roleType || 'Editor'} · {editor.email}</p></div>
                        </div>
                        <span className={`editor-status ${editor.active ? 'active' : 'inactive'}`}><i></i> {activeProjects.length > 0 ? 'Working' : editor.active ? 'Active' : 'Inactive'}</span>
                    </div>
                    <div className="editor-project-info">
                        <div><span>Current project</span><strong>{activeProjects[0]?.name || 'No active project'}</strong></div>
                        <em className="editor-completed-pill">{completedCount} completed</em>
                    </div>
                    <div className="pm-editor-picker">
                        <span className="pm-picker-label">Assigned Clients ({chosenClients.length} selected)</span>
                        {pmClients.length === 0 ? (
                            <small className="voice-hint">No clients available to assign yet.</small>
                        ) : (
                            <div className="pm-editor-chips">
                                {pmClients.map((clientItem) => {
                                    const checked = chosenClients.includes(String(clientItem._id));
                                    return (
                                        <button
                                            key={clientItem._id}
                                            type="button"
                                            className={`pm-editor-chip ${checked ? 'active' : ''}`}
                                            aria-pressed={checked}
                                            disabled={savingEditorId === editor._id}
                                            onClick={() => toggleEditorClient(editor._id, String(clientItem._id))}
                                        >
                                            <span>{checked ? '✓' : '+'}</span>
                                            <em>{clientItem.name}</em>
                                        </button>
                                    );
                                })}
                            </div>
                        )}
                    </div>
                    <div className="pm-editor-rate-row">
                        <label>
                            <span>Editor pay / video (₹)</span>
                            <input
                                type="number"
                                min="0"
                                placeholder="e.g. 500"
                                value={editorRateDrafts[editor._id] ?? (editor.ratePerVideo ? String(editor.ratePerVideo) : '')}
                                onChange={(e) => setEditorRateDrafts((prev) => ({ ...prev, [editor._id]: e.target.value }))}
                            />
                        </label>
                        <button type="button" className="secondary compact" disabled={savingRateId === editor._id} onClick={() => saveEditorRate(editor)}>
                            {savingRateId === editor._id ? 'Saving…' : 'Save pay rate'}
                        </button>
                    </div>
                    <div className="editor-card-actions">
                        <button
                            type="button"
                            className="primary compact"
                            disabled={savingEditorId === editor._id || pmClients.length === 0}
                            onClick={() => saveEditorClients(editor)}
                        >
                            {savingEditorId === editor._id ? 'Saving…' : 'Save assigned clients ✓'}
                        </button>
                        <button type="button" className="secondary compact" onClick={() => setSelectedEditor(editor)}>View profile</button>
                    </div>
                </article>;
            })}</div>
        </>}
        {page === 'invoices' && <PmInvoicesSection />}
        {page === 'payments' && <>
            <Header title="Client payments" subtitle="All payment details and receipts submitted by clients appear here (hidden from Editors)." />
            <div className="table-card">
                <table>
                    <thead><tr><th>Client</th><th>Project</th><th>Amount</th><th>Transaction &amp; Note</th><th>Date</th><th>Status</th><th>Receipt</th><th>Actions</th></tr></thead>
                    <tbody>
                        {clientPayments.length === 0 ? (
                            <tr><td colSpan="8" className="table-empty-cell">No client payments submitted yet.</td></tr>
                        ) : clientPayments.map((cp) => (
                            <tr key={cp._id}>
                                <td><strong>{cp.client?.name || 'Client'}</strong><small>{cp.client?.email}{cp.client?.assignedManager?.name ? ` · Mgr: ${cp.client.assignedManager.name}` : ''}</small></td>
                                <td>{cp.project?.name || 'General payment'}</td>
                                <td><strong>{money(cp.amount)}</strong></td>
                                <td>{cp.transactionId || cp.paymentMethod || 'UPI / Bank'}{cp.note && <small>{cp.note}</small>}</td>
                                <td>{new Date(cp.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}</td>
                                <td><span className={`status ${cp.status === 'Paid' ? 'completed' : cp.status === 'Rejected' ? 'revision-requested' : 'submitted'}`}>{cp.status}</span></td>
                                <td>{cp.screenshotUrl ? <button type="button" className="secondary compact" onClick={() => setPaymentScreenshotPreview({ url: cp.screenshotUrl, clientName: cp.client?.name || 'Client', amount: cp.amount })}>View screenshot</button> : <small className="payout-empty">No image</small>}</td>
                                <td>
                                    <div className="table-actions">
                                        {cp.status !== 'Paid' && (
                                            <button type="button" className="secondary compact" disabled={managingClientPaymentId === cp._id} onClick={() => updateClientPaymentStatus(cp, 'Paid')}>
                                                {managingClientPaymentId === cp._id ? 'Saving…' : 'Mark Paid'}
                                            </button>
                                        )}
                                        {cp.status !== 'Rejected' && (
                                            <button type="button" className="secondary compact payout-delete" disabled={managingClientPaymentId === cp._id} onClick={() => updateClientPaymentStatus(cp, 'Rejected')}>
                                                Reject
                                            </button>
                                        )}
                                    </div>
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
            {paymentScreenshotPreview && (
                <div className="payout-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) setPaymentScreenshotPreview(null); }}>
                    <section className="payout-dialog payout-preview-dialog" role="dialog" aria-modal="true">
                        <div className="payout-dialog-heading">
                            <div><p className="eyebrow">CLIENT PAYMENT RECEIPT</p><h2>{paymentScreenshotPreview.clientName} — {money(paymentScreenshotPreview.amount)}</h2></div>
                            <button type="button" className="payout-close" onClick={() => setPaymentScreenshotPreview(null)}>×</button>
                        </div>
                        <img className="payout-preview-image" src={paymentScreenshotPreview.url} alt="Client payment screenshot" />
                    </section>
                </div>
            )}
        </>}
        {page === 'settings' && <MyDetailsSection user={user} onUserUpdate={onUserUpdate} title="My details" subtitle="Manage your Project Manager name, email, and WhatsApp number." />}
        {selectedEditor && <div className="payout-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) setSelectedEditor(null); }}>
            <section className="payout-dialog editor-detail-dialog" role="dialog" aria-modal="true" aria-labelledby="pm-editor-title">
                <div className="payout-dialog-heading"><div><p className="eyebrow">EDITOR PROFILE</p><h2 id="pm-editor-title">{selectedEditor.name}</h2></div><button type="button" className="payout-close" onClick={() => setSelectedEditor(null)}>×</button></div>
                <dl className="editor-detail-grid">
                    <div><dt>Email</dt><dd>{selectedEditor.email || 'Not provided'}</dd></div>
                    <div><dt>Phone</dt><dd>{selectedEditor.phone || 'Not provided'}</dd></div>
                    <div><dt>Role</dt><dd>{selectedEditor.roleType || 'Editor'}</dd></div>
                    <div><dt>Status</dt><dd>{selectedEditor.active ? 'Active' : 'Inactive'}</dd></div>
                </dl>
                <div className="payout-dialog-actions"><button type="button" className="primary" onClick={() => setSelectedEditor(null)}>Close</button></div>
            </section>
        </div>}
        {reworkTarget && <div className="payout-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget && !reworkSubmitting) setReworkTarget(null); }}>
            <section className="payout-dialog rework-dialog" role="dialog" aria-modal="true" aria-labelledby="pm-rework-title">
                <div className="payout-dialog-heading"><div><p className="eyebrow">SEND REWORK TO EDITOR</p><h2 id="pm-rework-title">{reworkTarget.project?.name}</h2></div><button type="button" className="payout-close" disabled={reworkSubmitting} onClick={() => setReworkTarget(null)}>×</button></div>
                <form onSubmit={submitRework}>
                    <label className="payout-field">Rework instructions<textarea className="rework-textarea" required rows="3" placeholder="Mention timestamps or edit changes..." value={reworkComment} onChange={(e) => setReworkComment(e.target.value)} /></label>
                    <label className="payout-field">Rework deadline<DeadlineDateTimePicker value={reworkDeadline} onChange={(val) => setReworkDeadline(val)} placeholder="Keep existing or pick new deadline" /></label>
                    <div className="payout-dialog-actions"><button type="button" className="secondary" disabled={reworkSubmitting} onClick={() => setReworkTarget(null)}>Cancel</button><button type="submit" className="primary" disabled={reworkSubmitting}>{reworkSubmitting ? 'Sending…' : 'Send Rework →'}</button></div>
                </form>
            </section>
        </div>}
        {chatProject && <ProjectChatModal project={chatProject} currentUser={user} onClose={() => setChatProject(null)} />}
    </>;
}

function ClientView({ onBusy, page, user, onUserUpdate, onNavigate }) {
    const emptyForm = {
        name: '',
        clientName: user?.name || '',
        footageLink: '',
        referenceLink: '',
        amount: '',
        description: '',
        deadline: ''
    };
    const [projects, setProjects] = useState([]);
    const [submissions, setSubmissions] = useState([]);
    const [clientPayments, setClientPayments] = useState([]);
    const [reviewDrafts, setReviewDrafts] = useState({});
    const [paymentForm, setPaymentForm] = useState({ projectId: '', amount: '', transactionId: '', paymentMethod: 'UPI', note: '', screenshot: null });
    const [payingSubmitting, setPayingSubmitting] = useState(false);
    const [paymentPreviewUrl, setPaymentPreviewUrl] = useState(null);
    const [editingProjectId, setEditingProjectId] = useState(null);
    const [form, setForm] = useState(emptyForm);
    const [existingVoiceUrl, setExistingVoiceUrl] = useState('');
    const [removeVoice, setRemoveVoice] = useState(false);
    const [voiceBlob, setVoiceBlob] = useState(null);
    const [voiceUrl, setVoiceUrl] = useState('');
    const [recording, setRecording] = useState(false);
    const [recordSeconds, setRecordSeconds] = useState(0);
    const [recordError, setRecordError] = useState('');
    const [submittingProject, setSubmittingProject] = useState(false);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [chatProject, setChatProject] = useState(null);
    const [reworkChatProject, setReworkChatProject] = useState(null);
    const [chatPeerId, setChatPeerId] = useState('');
    const failCountRef = useRef(0);
    const recorderRef = useRef(null);
    const streamRef = useRef(null);
    const timerRef = useRef(null);
    const chunksRef = useRef([]);

    const stopRecordingTracks = () => {
        if (timerRef.current) {
            window.clearInterval(timerRef.current);
            timerRef.current = null;
        }
        if (streamRef.current) {
            streamRef.current.getTracks().forEach((track) => track.stop());
            streamRef.current = null;
        }
    };

    const clearVoiceDraft = () => {
        if (voiceUrl) URL.revokeObjectURL(voiceUrl);
        setVoiceUrl('');
        setVoiceBlob(null);
        setRecordSeconds(0);
    };

    const resetUploadForm = () => {
        if (recorderRef.current && recorderRef.current.state !== 'inactive') {
            recorderRef.current.onstop = null;
            recorderRef.current.stop();
        }
        recorderRef.current = null;
        stopRecordingTracks();
        clearVoiceDraft();
        setRecording(false);
        setRecordError('');
        setEditingProjectId(null);
        setExistingVoiceUrl('');
        setRemoveVoice(false);
        setForm({ ...emptyForm, clientName: user?.name || '' });
    };

    useEffect(() => () => {
        if (recorderRef.current && recorderRef.current.state !== 'inactive') {
            recorderRef.current.onstop = null;
            recorderRef.current.stop();
        }
        stopRecordingTracks();
    }, []);

    const startVoiceRecording = async () => {
        setRecordError('');
        if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
            setRecordError('Voice recording is not supported in this browser. Type your project brief below.');
            return;
        }
        try {
            clearVoiceDraft();
            setRemoveVoice(false);
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            streamRef.current = stream;
            const mimeType = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : '';
            const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
            chunksRef.current = [];
            recorder.ondataavailable = (event) => {
                if (event.data?.size > 0) chunksRef.current.push(event.data);
            };
            recorder.onstop = () => {
                const finalType = recorder.mimeType || 'audio/webm';
                const blob = new Blob(chunksRef.current, { type: finalType });
                setVoiceBlob(blob);
                setVoiceUrl(URL.createObjectURL(blob));
                stopRecordingTracks();
                setRecording(false);
            };
            recorderRef.current = recorder;
            recorder.start();
            setRecordSeconds(0);
            setRecording(true);
            timerRef.current = window.setInterval(() => setRecordSeconds((s) => s + 1), 1000);
        } catch {
            stopRecordingTracks();
            setRecordError('Microphone access denied. Allow mic permission or enter your text brief below.');
        }
    };

    const stopVoiceRecording = () => {
        if (recorderRef.current && recorderRef.current.state !== 'inactive') {
            recorderRef.current.stop();
        } else {
            stopRecordingTracks();
            setRecording(false);
        }
    };

    const load = async (silent = false) => {
        try {
            const [p, s, pay] = await Promise.all([api('/api/projects'), api('/api/submissions'), api('/api/client/payments')]);
            failCountRef.current = 0;
            setProjects(p);
            setSubmissions(s);
            setClientPayments(pay);
            setError('');
        } catch (e) {
            failCountRef.current += 1;
            if (!silent || failCountRef.current >= 2) setError(e.message);
        }
    };
    const loadRef = useRef(load);
    loadRef.current = load;
    useEffect(() => {
        const timer = window.setInterval(() => loadRef.current(true), 5000);
        return () => window.clearInterval(timer);
    }, []);
    useEffect(() => {
        setError('');
        loadRef.current(false);
    }, [page]);

    const openNewUpload = () => {
        resetUploadForm();
        setNotice('');
        onNavigate('upload');
    };

    const openEditUpload = (project) => {
        resetUploadForm();
        setNotice('');
        setEditingProjectId(project._id);
        setForm({
            name: project.name || '',
            clientName: project.clientName || user?.name || '',
            footageLink: project.footageLink || '',
            referenceLink: project.referenceLink || '',
            amount: String(project.amount ?? ''),
            description: project.description === 'Voice brief attached' ? '' : (project.description || ''),
            deadline: toLocalDateTimeInput(project.deadline)
        });
        setExistingVoiceUrl(project.briefVoiceUrl || '');
        setRemoveVoice(false);
        onNavigate('upload');
    };

    const saveProject = async (event) => {
        event.preventDefault();
        setError('');
        setRecordError('');
        const hasText = Boolean(form.description.trim());
        const hasVoice = Boolean(voiceBlob) || (Boolean(existingVoiceUrl) && !removeVoice);
        if (!hasText && !hasVoice) {
            setRecordError('Provide a text brief or record a voice brief before saving.');
            return;
        }
        setSubmittingProject(true);
        onBusy(true);
        setNotice('');
        try {
            const body = new FormData();
            body.append('name', form.name.trim());
            body.append('clientName', (form.clientName || user?.name || 'Client').trim());
            body.append('footageLink', form.footageLink.trim());
            body.append('referenceLink', form.referenceLink.trim());
            body.append('amount', String(Number(form.amount || 0)));
            body.append('deadline', new Date(form.deadline).toISOString());
            body.append('description', form.description.trim());
            if (removeVoice && !voiceBlob) body.append('removeVoice', 'true');
            if (voiceBlob) {
                const ext = voiceBlob.type.includes('mp4') ? 'm4a' : voiceBlob.type.includes('ogg') ? 'ogg' : 'webm';
                body.append('briefVoice', voiceBlob, `client-brief.${ext}`);
            }

            if (editingProjectId) {
                await api(`/api/projects/${editingProjectId}`, { method: 'PATCH', body });
                setNotice(`Updated "${form.name.trim()}" details.`);
            } else {
                const created = await api('/api/projects', { method: 'POST', body });
                const editorTeam = (created.eligibleEditors || []).map((editor) => editor.name).filter(Boolean);
                const routingMessage = created.assignedEditor?.name
                    ? `Assigned directly to ${created.assignedEditor.name}.`
                    : editorTeam.length > 0
                        ? `Sent to your permanent editor team (${editorTeam.join(', ')}); one editor will accept it.`
                        : 'Your Project Manager will assign an editor.';
                setNotice(`Uploaded "${form.name.trim()}". ${routingMessage}`);
            }
            resetUploadForm();
            await load();
            onNavigate('projects');
        } catch (e) { setError(e.message); }
        finally {
            setSubmittingProject(false);
            onBusy(false);
        }
    };

    const approveDelivery = async (project) => {
        const draft = reviewDrafts[project._id] || {
            rating: project.clientReviewRating || 5,
            goods: project.clientEditorGoods || '',
            bads: project.clientEditorBads || '',
            comment: project.clientReviewComment || ''
        };
        onBusy(true);
        setNotice('');
        try {
            await api(`/api/projects/${project._id}/client-approve`, {
                method: 'POST',
                body: JSON.stringify({
                    ...(draft.rating ? { rating: Number(draft.rating) } : {}),
                    goods: draft.goods || '',
                    bads: draft.bads || '',
                    comment: draft.comment || ''
                })
            });
            setNotice(`Approved "${project.name}" and sent your editor review to Admin & Project Manager.`);
            await load();
        } catch (e) { setError(e.message); }
        finally { onBusy(false); }
    };

    const submitClientReview = async (project) => {
        const draft = reviewDrafts[project._id] || {
            rating: project.clientReviewRating || 5,
            goods: project.clientEditorGoods || '',
            bads: project.clientEditorBads || '',
            comment: project.clientReviewComment || ''
        };
        onBusy(true);
        setNotice('');
        setError('');
        try {
            await api(`/api/projects/${project._id}/client-review`, {
                method: 'POST',
                body: JSON.stringify({
                    ...(draft.rating ? { rating: Number(draft.rating) } : {}),
                    goods: draft.goods ?? project.clientEditorGoods ?? '',
                    bads: draft.bads ?? project.clientEditorBads ?? '',
                    comment: draft.comment ?? project.clientReviewComment ?? ''
                })
            });
            setNotice(`Editor review for "${project.name}" saved for Admin & Project Manager.`);
            await load();
        } catch (e) { setError(e.message); }
        finally { onBusy(false); }
    };

    const submitClientPayment = async (event) => {
        event.preventDefault();
        if (payingSubmitting) return;
        setPayingSubmitting(true);
        setError('');
        setNotice('');
        try {
            const body = new FormData();
            if (paymentForm.projectId) body.append('projectId', paymentForm.projectId);
            body.append('amount', String(Number(paymentForm.amount)));
            body.append('transactionId', paymentForm.transactionId.trim());
            body.append('paymentMethod', paymentForm.paymentMethod);
            body.append('note', paymentForm.note.trim());
            if (paymentForm.screenshot) body.append('screenshot', paymentForm.screenshot);
            await api('/api/client/payments', { method: 'POST', body });
            setPaymentForm({ projectId: '', amount: '', transactionId: '', paymentMethod: 'UPI', note: '', screenshot: null });
            setNotice('Payment recorded successfully and visible in Admin Dashboard.');
            await load();
        } catch (e) { setError(e.message); }
        finally { setPayingSubmitting(false); }
    };

    const readyForApproval = projects.filter((p) => ['Submitted', 'Admin Approved'].includes(p.status));

    return <>
        {error && <div className="alert page-alert">{error}</div>}
        {notice && <div className="login-notice page-alert admin-notice-banner" role="status"><span>✓ {notice}</span><button type="button" className="notice-dismiss" aria-label="Dismiss notice" onClick={() => setNotice('')}>×</button></div>}
        {page === 'dashboard' && <>
            <Header title={`${getTimeGreeting()}, ${user?.name || 'Client'}`} subtitle="Client Dashboard — upload raw footage, track progress, and approve final edits." action={<button type="button" className="primary" onClick={openNewUpload}>⬆ Upload video</button>} />
            {readyForApproval.length > 0 && (
                <div className="marketplace-alert review-alert" role="alert">
                    <span className="alert-bell">✓</span>
                    <div>
                        <strong>{readyForApproval.length} video delivery(ies) in your Review queue</strong>
                        <p>Watch delivered videos, rate the editor with goods &amp; bads, send rework, or approve.</p>
                    </div>
                    <button type="button" className="primary compact" onClick={() => onNavigate('review')}>Open Review queue →</button>
                </div>
            )}
            <MonthlyDashboardPanel role="client" />
            <div className="dashboard-live-grid">
                <section className="live-panel">
                    <div className="live-panel-head">
                        <div><p className="eyebrow">QUICK START</p><h2>Upload video materials</h2></div>
                        <button type="button" className="secondary compact" onClick={openNewUpload}>Open Upload Page →</button>
                    </div>
                    <div className="live-timeline">
                        <div className="timeline-item"><span className="timeline-icon">📁</span><div><strong>1. Google Drive footage</strong><p>Share raw clips, B-roll, and audio stems from Google Drive</p></div></div>
                        <div className="timeline-item"><span className="timeline-icon">▶</span><div><strong>2. Reference video links</strong><p>Attach style, pacing, or edit examples to match your vision</p></div></div>
                        <div className="timeline-item"><span className="timeline-icon">🎙</span><div><strong>3. Voice &amp; text brief</strong><p>Record voice instructions and write project notes anytime</p></div></div>
                    </div>
                </section>
                <section className="live-panel">
                    <div className="live-panel-head">
                        <div><p className="eyebrow">DEDICATED TEAM</p><h2>Your permanent editor(s)</h2></div>
                        {Array.isArray(user?.permanentEditors) && user.permanentEditors.length > 0 && (
                            <button type="button" className="secondary compact" onClick={() => { setChatPeerId(user.permanentEditors[0]._id); onNavigate('chat'); }}>💬 Message editor →</button>
                        )}
                    </div>
                    {Array.isArray(user?.permanentEditors) && user.permanentEditors.length > 0 ? (
                        <div className="live-timeline">
                            {user.permanentEditors.map((ed) => (
                                <div className="timeline-item" key={ed._id}>
                                    <span className="timeline-icon">✎</span>
                                    <div>
                                        <strong>{ed.name} · {ed.roleType || 'Editor'}</strong>
                                        <p>{user.permanentEditors.length === 1 ? 'Permanent editor — every video you upload auto-assigns directly to them' : 'Assigned permanent team — your uploaded videos go straight to them'}</p>
                                    </div>
                                    <small><button type="button" className="secondary compact" onClick={() => { setChatPeerId(ed._id); onNavigate('chat'); }}>💬 Chat</button></small>
                                </div>
                            ))}
                        </div>
                    ) : (
                        <div className="live-timeline">
                            <div className="timeline-item"><span className="timeline-icon">◷</span><div><strong>Awaiting permanent editor assignment</strong><p>Your Project Manager will assign your dedicated editor soon.</p></div></div>
                        </div>
                    )}
                </section>
            </div>
        </>}
        {page === 'upload' && <>
            <Header
                title={editingProjectId ? 'Update project details' : 'Upload video'}
                subtitle={editingProjectId ? 'Update footage Drive link, reference links, voice brief, or text instructions.' : 'Share your raw footage Drive link, reference video link, and brief in voice and text.'}
                action={editingProjectId && <button type="button" className="secondary" onClick={openNewUpload}>+ Switch to new upload</button>}
            />
            <form className="client-upload-layout" onSubmit={saveProject}>
                <div className="client-upload-main">
                    <section className="settings-card client-upload-card">
                        <div className="settings-heading">
                            <div className="avatar large">1</div>
                            <div><p className="eyebrow">STEP 1 · PROJECT DETAILS</p><h2>Video project info</h2></div>
                        </div>
                        <div className="form-grid">
                            <label>Project name
                                <input required placeholder="e.g. Product Launch Reel" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
                            </label>
                            <label>Brand / Client name
                                <input required placeholder="Your name or brand" value={form.clientName} onChange={(e) => setForm({ ...form, clientName: e.target.value })} />
                            </label>
                            <label className="wide">Deadline (Date &amp; Time)
                                <DeadlineDateTimePicker required value={form.deadline} onChange={(val) => setForm({ ...form, deadline: val })} />
                            </label>
                        </div>
                    </section>

                    <section className="settings-card client-upload-card">
                        <div className="settings-heading">
                            <div className="avatar large">2</div>
                            <div><p className="eyebrow">STEP 2 · MEDIA LINKS</p><h2>Footage &amp; reference links</h2></div>
                        </div>
                        <label>Footage link
                            <input required type="url" placeholder="https://drive.google.com/..." value={form.footageLink} onChange={(e) => setForm({ ...form, footageLink: e.target.value })} />
                        </label>
                        <label>Reference link <span className="optional-label-tag">(optional)</span>
                            <input placeholder="https://..." value={form.referenceLink} onChange={(e) => setForm({ ...form, referenceLink: e.target.value })} />
                        </label>
                    </section>

                    <section className="settings-card client-upload-card">
                        <div className="settings-heading">
                            <div className="avatar large">3</div>
                            <div><p className="eyebrow">STEP 3 · CREATIVE BRIEF</p><h2>Voice &amp; text description</h2></div>
                        </div>
                        {recordError && <div className="alert">{recordError}</div>}
                        <div className="voice-recorder-box client-voice-box">
                            <div className="voice-recorder-head">
                                <strong>🎙 Voice brief</strong>
                                {recording && <span className="voice-rec-badge"><i></i> Recording {pad2(Math.floor(recordSeconds / 60))}:{pad2(recordSeconds % 60)}</span>}
                            </div>
                            <div className="voice-recorder-controls">
                                {!recording ? (
                                    <button type="button" className="secondary" disabled={submittingProject} onClick={startVoiceRecording}>
                                        {voiceUrl || (existingVoiceUrl && !removeVoice) ? '🎙 Re-record voice' : '🎙 Record voice brief'}
                                    </button>
                                ) : (
                                    <button type="button" className="primary voice-stop-btn" onClick={stopVoiceRecording}>⏹ Stop recording</button>
                                )}
                                {voiceUrl && !recording && (
                                    <button type="button" className="secondary compact" disabled={submittingProject} onClick={clearVoiceDraft}>Discard new audio</button>
                                )}
                                {!voiceUrl && existingVoiceUrl && !removeVoice && !recording && (
                                    <button type="button" className="secondary compact payout-delete" disabled={submittingProject} onClick={() => setRemoveVoice(true)}>Remove saved audio</button>
                                )}
                            </div>
                            {voiceUrl && <audio className="voice-player" controls src={voiceUrl} />}
                            {!voiceUrl && existingVoiceUrl && !removeVoice && (
                                <div className="brief-voice-inline">
                                    <small>Saved voice brief</small>
                                    <audio className="voice-player" controls src={existingVoiceUrl} preload="metadata" />
                                </div>
                            )}
                            {!voiceUrl && (!existingVoiceUrl || removeVoice) && !recording && (
                                <small className="voice-hint">Explain cuts, pacing, music mood, or key moments in your own voice.</small>
                            )}
                        </div>
                        <label>Text brief &amp; editing notes
                            <textarea rows="4" placeholder="Write clear instructions, target duration, subtitles, color mood, or timestamps..." value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
                            <small className="field-help">You can provide both a voice note and written instructions.</small>
                        </label>
                        <div className="settings-actions">
                            <button type="submit" className="primary" disabled={submittingProject || recording}>
                                {submittingProject ? 'Saving…' : editingProjectId ? 'Update project details ✓' : 'Publish project for editing →'}
                            </button>
                            {editingProjectId && (
                                <button type="button" className="secondary" disabled={submittingProject} onClick={() => { resetUploadForm(); onNavigate('projects'); }}>Cancel edit</button>
                            )}
                        </div>
                    </section>
                </div>

                <aside className="notification-card client-upload-aside">
                    <p className="eyebrow">UPLOAD CHECKLIST</p>
                    <h2>Live summary</h2>
                    <div className="channel-row"><span>📁</span><div><strong>Raw footage</strong><small>{form.footageLink ? 'Drive link added ✓' : 'Waiting for Drive link'}</small></div></div>
                    <div className="channel-row"><span>▶</span><div><strong>Reference video</strong><small>{form.referenceLink ? 'Reference added ✓' : 'Optional'}</small></div></div>
                    <div className="channel-row"><span>🎙</span><div><strong>Voice brief</strong><small>{voiceBlob || (existingVoiceUrl && !removeVoice) ? 'Audio attached ✓' : 'Not recorded yet'}</small></div></div>
                    <div className="channel-row"><span>📝</span><div><strong>Text brief</strong><small>{form.description.trim() ? 'Notes added ✓' : 'Optional if voice added'}</small></div></div>
                    <div className="channel-row"><span>🔒</span><div><strong>Permanent editor</strong><small>{user?.permanentEditors?.length === 1 ? `${user.permanentEditors[0].name} (auto-assigned on publish)` : user?.permanentEditors?.length > 1 ? user.permanentEditors.map((e) => e.name).join(', ') : 'Assigned by Project Manager'}</small></div></div>
                </aside>
            </form>
        </>}
        {page === 'projects' && <>
            <Header title="My projects" subtitle="Review uploaded materials, update project briefs, and chat with assigned editors." action={<button type="button" className="primary" onClick={openNewUpload}>⬆ Upload video</button>} />
            {projects.length === 0 ? (
                <div className="empty wallet-empty-card">
                    <strong>No uploaded video projects yet</strong>
                    <p>Use the Upload video page to share your Drive footage link, reference video, and voice/text brief.</p>
                </div>
            ) : (
                <div className="project-grid">
                    {projects.map((project) => (
                        <article className="project-card" key={project._id}>
                            <div className="card-head">
                                <span className={`status ${statusClass(project.status)}`}>{statusLabel(project.status)}</span>
                                <strong>{money(project.amount)}</strong>
                            </div>
                            <p className="client-name">{project.clientName}</p>
                            <h3>{project.name}</h3>
                            <p className="description">{project.description}</p>
                            {project.briefVoiceUrl && (
                                <div className="brief-voice-inline">
                                    <small>🎙 Voice brief</small>
                                    <audio className="voice-player" controls src={project.briefVoiceUrl} preload="metadata" />
                                </div>
                            )}
                            <div className="project-meta">
                                <span>◷ Due {formatDeadline(project.deadline)}</span>
                                <span>{project.assignedEditor?.name ? `✎ ${project.assignedEditor.name}` : project.eligibleEditors?.length ? `Sent to ${project.eligibleEditors.map((e) => e.name).join(', ')}` : 'Waiting for editor assignment'}</span>
                            </div>
                            <div className="project-detail-links">
                                {project.footageLink && <a className="video-link" href={project.footageLink} target="_blank" rel="noreferrer">📁 Raw footage ↗</a>}
                                {project.referenceLink && <a className="video-link" href={project.referenceLink} target="_blank" rel="noreferrer">▶ Reference ↗</a>}
                            </div>
                            <div className="card-footer-actions">
                                <button type="button" className="secondary compact" onClick={() => openEditUpload(project)}>✎ Update details</button>
                                {project.assignedEditor && <button type="button" className="secondary compact" onClick={() => setChatProject(project)}>💬 Project chat</button>}
                                {project.assignedEditor?._id && <button type="button" className="secondary compact" onClick={() => { setChatPeerId(project.assignedEditor._id); onNavigate('chat'); }}>💬 Personal chat</button>}
                            </div>
                        </article>
                    ))}
                </div>
            )}
        </>}
        {page === 'review' && <>
            <Header title="Review queue" subtitle="Videos uploaded by editors come only here. Rate the editor, write their goods &amp; bads, request rework, or approve." />
            {submissions.length === 0 ? (
                <div className="empty wallet-empty-card"><strong>No deliveries in Review queue yet</strong><p>Once an editor uploads a finished video for your project, it will appear here.</p></div>
            ) : (
                <div className="project-grid">{submissions.map((submission) => {
                    const project = submission.project || {};
                    const isCompleted = project.status === 'Completed';
                    const canApprove = ['Submitted', 'Admin Approved'].includes(project.status);
                    const canRework = ['Submitted', 'Admin Approved', 'Revision Requested'].includes(project.status);
                    const canReview = ['Submitted', 'Admin Approved', 'Completed'].includes(project.status);
                    const draft = reviewDrafts[project._id] || {
                        rating: project.clientReviewRating || 5,
                        goods: project.clientEditorGoods || '',
                        bads: project.clientEditorBads || '',
                        comment: project.clientReviewComment || ''
                    };
                    const chatTarget = { ...project, assignedEditor: submission.editor };
                    return <article className="review-card" key={submission._id}>
                        <div className="card-head">
                            <span className={`status ${statusClass(isCompleted ? 'Completed' : submission.status)}`}>{isCompleted ? 'Completed' : statusLabel(submission.status)}</span>
                            <strong>{money(project.amount)}</strong>
                        </div>
                        <p className="client-name">{project.clientName || user?.name || 'Client'}</p>
                        <h3>{project.name || 'Untitled project'}</h3>
                        <div className="review-meta">
                            <span>Editor: <strong>{submission.editor?.name || 'Editor'}</strong></span>
                            <small>Submitted {formatDeadline(submission.createdAt)}</small>
                        </div>
                        <a className="video-link" href={submission.link} target="_blank" rel="noreferrer">Watch video ↗</a>
                        {canRework && (
                            <div className="button-row client-review-actions">
                                <button type="button" className="secondary" onClick={() => setReworkChatProject(chatTarget)}>
                                    {project.status === 'Revision Requested' ? '💬 Rework chat' : '🔁 Rework'}
                                </button>
                                {submission.editor?._id && (
                                    <button type="button" className="secondary" onClick={() => { setChatPeerId(submission.editor._id); onNavigate('chat'); }}>
                                        💬 Personal chat
                                    </button>
                                )}
                            </div>
                        )}
                        {project.status === 'Revision Requested' && (
                            <div className="review-status-note">Rework sent — waiting for editor to upload updated video</div>
                        )}
                        {canReview && (
                            <div className="client-review-form">
                                <div className="client-rating-row">
                                    <span>Rate editor:</span>
                                    {[1, 2, 3, 4, 5].map((star) => (
                                        <button
                                            key={star}
                                            type="button"
                                            className={`star-btn ${(Number(draft.rating) || 0) >= star ? 'active' : ''}`}
                                            onClick={() => setReviewDrafts((prev) => ({ ...prev, [project._id]: { ...draft, rating: star } }))}
                                        >★</button>
                                    ))}
                                </div>
                                <label className="client-review-field">
                                    <span>Editor&apos;s Goods (Strengths)</span>
                                    <textarea
                                        rows="2"
                                        placeholder="What did the editor do well? (e.g. pacing, cuts, color grading...)"
                                        value={draft.goods}
                                        onChange={(e) => setReviewDrafts((prev) => ({ ...prev, [project._id]: { ...draft, goods: e.target.value } }))}
                                    />
                                </label>
                                <label className="client-review-field">
                                    <span>Editor&apos;s Bads (Areas to improve)</span>
                                    <textarea
                                        rows="2"
                                        placeholder="What can the editor improve? (e.g. audio sync, captions, transitions...)"
                                        value={draft.bads}
                                        onChange={(e) => setReviewDrafts((prev) => ({ ...prev, [project._id]: { ...draft, bads: e.target.value } }))}
                                    />
                                </label>
                                <label className="client-review-field">
                                    <span>Additional notes (optional)</span>
                                    <textarea
                                        rows="2"
                                        placeholder="Any overall feedback about this editor..."
                                        value={draft.comment}
                                        onChange={(e) => setReviewDrafts((prev) => ({ ...prev, [project._id]: { ...draft, comment: e.target.value } }))}
                                    />
                                </label>
                                {canApprove ? (
                                    <button type="button" className="primary full" onClick={() => approveDelivery(project)}>Approve &amp; Submit Editor Review ✓</button>
                                ) : (
                                    <button type="button" className="secondary compact" onClick={() => submitClientReview(project)}>
                                        {project.clientReviewedAt ? 'Update Editor Review →' : 'Submit Editor Review →'}
                                    </button>
                                )}
                            </div>
                        )}
                        {isCompleted && <div className="countdown-banner is-submitted"><span>✓ Approved by you</span><strong>Completed</strong></div>}
                    </article>;
                })}</div>
            )}
        </>}
        {page === 'chat' && <PersonalChatSection user={user} initialPeerId={chatPeerId} />}
        {page === 'payments' && <>
            <Header title="Payments" subtitle="Submit payment details for your projects — reflected automatically in Admin Dashboard." />
            <div className="settings-grid">
                <form className="settings-card client-upload-card" onSubmit={submitClientPayment}>
                    <div className="settings-heading">
                        <div className="avatar large">₹</div>
                        <div><p className="eyebrow">RECORD PAYMENT</p><h2>Pay for your project</h2></div>
                    </div>
                    <label>Project (optional)
                        <select
                            className="manager-assign-select"
                            value={paymentForm.projectId}
                            onChange={(e) => {
                                const pid = e.target.value;
                                const matched = projects.find((p) => p._id === pid);
                                setPaymentForm((prev) => ({
                                    ...prev,
                                    projectId: pid,
                                    amount: !prev.amount && matched?.amount ? String(matched.amount) : prev.amount
                                }));
                            }}
                        >
                            <option value="">General payment / Retainer</option>
                            {projects.map((p) => (
                                <option key={p._id} value={p._id}>{p.name} ({money(p.amount)})</option>
                            ))}
                        </select>
                    </label>
                    <label>Amount paid (₹)
                        <input required type="number" min="1" step="0.01" placeholder="e.g. 2500" value={paymentForm.amount} onChange={(e) => setPaymentForm({ ...paymentForm, amount: e.target.value })} />
                    </label>
                    <label>Payment method
                        <select className="manager-assign-select" value={paymentForm.paymentMethod} onChange={(e) => setPaymentForm({ ...paymentForm, paymentMethod: e.target.value })}>
                            <option value="UPI">UPI</option>
                            <option value="Bank Transfer">Bank Transfer</option>
                            <option value="Card">Card</option>
                            <option value="Other">Other</option>
                        </select>
                    </label>
                    <label>UPI / Transaction reference ID
                        <input placeholder="e.g. 671038539073" value={paymentForm.transactionId} onChange={(e) => setPaymentForm({ ...paymentForm, transactionId: e.target.value })} />
                    </label>
                    <div className="payout-field">
                        <span>Payment screenshot (optional)</span>
                        {!paymentForm.screenshot ? (
                            <label className="upload-dropzone client-payment-dropzone">
                                <input className="sr-only-file" type="file" accept="image/*" onChange={(e) => setPaymentForm({ ...paymentForm, screenshot: e.target.files?.[0] || null })} />
                                <span className="upload-dropzone-icon" aria-hidden="true">↑</span>
                                <strong>Upload payment screenshot</strong>
                                <small>PNG, JPG or WEBP receipt</small>
                            </label>
                        ) : (
                            <div className="upload-preview-card is-valid client-payment-file-card">
                                <div className="upload-preview-meta">
                                    <strong>✓ {paymentForm.screenshot.name}</strong>
                                    <small>{Math.max(1, Math.round(paymentForm.screenshot.size / 1024))} KB · Ready to attach</small>
                                    <div className="upload-preview-actions">
                                        <label className="secondary compact upload-change-btn">
                                            Change
                                            <input className="sr-only-file" type="file" accept="image/*" onChange={(e) => setPaymentForm({ ...paymentForm, screenshot: e.target.files?.[0] || null })} />
                                        </label>
                                        <button type="button" className="secondary compact payout-delete" onClick={() => setPaymentForm({ ...paymentForm, screenshot: null })}>Remove</button>
                                    </div>
                                </div>
                            </div>
                        )}
                    </div>
                    <label>Note (optional)
                        <textarea rows="2" placeholder="Payment remark or invoice note..." value={paymentForm.note} onChange={(e) => setPaymentForm({ ...paymentForm, note: e.target.value })} />
                    </label>
                    <div className="settings-actions">
                        <button type="submit" className="primary" disabled={payingSubmitting}>{payingSubmitting ? 'Submitting…' : 'Submit payment ✓'}</button>
                    </div>
                </form>
                <aside className="notification-card">
                    <p className="eyebrow">PAYMENT SUMMARY</p>
                    <h2>Your payments ({clientPayments.length})</h2>
                    <div className="channel-row"><span>₹</span><div><strong>Total paid</strong><small>{money(clientPayments.reduce((sum, cp) => sum + (cp.amount || 0), 0))}</small></div></div>
                    <div className="channel-row"><span>▣</span><div><strong>Linked projects</strong><small>{projects.length} project(s)</small></div></div>
                </aside>
            </div>
            <section className="admin-accounts-panel">
                <div className="admin-accounts-head"><div><p className="eyebrow">HISTORY</p><h2>Submitted payments ({clientPayments.length})</h2></div></div>
                <div className="table-card">
                    <table>
                        <thead><tr><th>Date</th><th>Project</th><th>Amount</th><th>Transaction ID</th><th>Status</th><th>Receipt</th></tr></thead>
                        <tbody>
                            {clientPayments.length === 0 ? (
                                <tr><td colSpan="6" className="table-empty-cell">No payments submitted yet.</td></tr>
                            ) : clientPayments.map((cp) => (
                                <tr key={cp._id}>
                                    <td>{new Date(cp.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}</td>
                                    <td>{cp.project?.name || 'General payment'}</td>
                                    <td><strong>{money(cp.amount)}</strong></td>
                                    <td>{cp.transactionId || cp.paymentMethod || 'Recorded'}</td>
                                    <td><span className={`status ${cp.status === 'Paid' ? 'completed' : 'submitted'}`}>{cp.status}</span></td>
                                    <td>{cp.screenshotUrl ? <button type="button" className="secondary compact" onClick={() => setPaymentPreviewUrl(cp.screenshotUrl)}>View</button> : <small>—</small>}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </section>
            {paymentPreviewUrl && <div className="payout-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) setPaymentPreviewUrl(null); }}>
                <section className="payout-dialog payout-preview-dialog" role="dialog" aria-modal="true"><div className="payout-dialog-heading"><div><p className="eyebrow">PAYMENT RECEIPT</p><h2>Screenshot</h2></div><button type="button" className="payout-close" onClick={() => setPaymentPreviewUrl(null)}>×</button></div><img className="payout-preview-image" src={paymentPreviewUrl} alt="Payment receipt" /></section>
            </div>}
        </>}
        {page === 'settings' && <MyDetailsSection user={user} onUserUpdate={onUserUpdate} title="My details" subtitle="Manage your Client name, email, and WhatsApp number." />}
        {chatProject && <ProjectChatModal project={chatProject} currentUser={user} onClose={() => setChatProject(null)} />}
        {reworkChatProject && (
            <ProjectChatModal
                project={reworkChatProject}
                currentUser={user}
                reworkMode
                onReworkSent={() => {
                    setNotice(`Rework chat message sent to ${reworkChatProject.assignedEditor?.name || 'Editor'}.`);
                    load(true);
                }}
                onClose={() => setReworkChatProject(null)}
            />
        )}
    </>;
}

export default function App() {
    const [user, setUser] = useState(() => { try { return JSON.parse(localStorage.getItem('frameflow_user')); } catch { return null; } });
    const [page, setPage] = useState(() => window.location.hash.replace('#/', '') || 'dashboard');
    const [inviteToken, setInviteToken] = useState(() => getInviteTokenFromHash());
    const [busy, setBusy] = useState(false);
    const [switchingRole, setSwitchingRole] = useState(false);
    const [notifications, setNotifications] = useState([]);
    const [unreadNotifCount, setUnreadNotifCount] = useState(0);
    const [toastAlerts, setToastAlerts] = useState([]);
    const [notifPermission, setNotifPermission] = useState(() => getDesktopNotificationPermission());
    const seenNotifIdsRef = useRef(new Set());
    const notifBootstrappedKeyRef = useRef('');
    const navigate = (next) => { setPage(next); window.location.hash = `/${next}` };
    useEffect(() => {
        const onHashChange = () => setInviteToken(getInviteTokenFromHash());
        window.addEventListener('hashchange', onHashChange);
        return () => window.removeEventListener('hashchange', onHashChange);
    }, []);
    useEffect(() => {
        if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return undefined;
        navigator.serviceWorker.register('/sw.js').catch(() => undefined);
        const onSwMessage = (event) => {
            if (event?.data?.type === 'befhue:navigate' && event.data.route) {
                navigate(event.data.route);
            }
        };
        navigator.serviceWorker.addEventListener('message', onSwMessage);
        return () => navigator.serviceWorker.removeEventListener('message', onSwMessage);
    }, []);
    useEffect(() => {
        if (!user || !localStorage.getItem('frameflow_token')) return;
        api('/api/me').then((me) => {
            if (!me) return;
            const synced = {
                id: me._id || user.id,
                name: me.name || user.name,
                email: me.email || user.email,
                phone: me.phone || '',
                role: me.role || user.role,
                roleType: me.roleType || user.roleType || 'Editor',
                allowedRoles: Array.isArray(me.allowedRoles) ? me.allowedRoles : [me.role || user.role],
                assignedClients: Array.isArray(me.assignedClients) ? me.assignedClients : [],
                permanentEditors: Array.isArray(me.permanentEditors) ? me.permanentEditors : []
            };
            localStorage.setItem('frameflow_user', JSON.stringify(synced));
            setUser(synced);
        }).catch(() => undefined);
    }, []);
    useEffect(() => {
        if (!user?.id || !user?.role || !localStorage.getItem('frameflow_token')) {
            setNotifications([]);
            setUnreadNotifCount(0);
            setToastAlerts([]);
            notifBootstrappedKeyRef.current = '';
            seenNotifIdsRef.current = new Set();
            return undefined;
        }
        let cancelled = false;
        const sessionKey = `${user.id}:${user.role}`;
        const pollNotifications = async () => {
            try {
                const data = await api('/api/notifications');
                if (cancelled || !data) return;
                const list = Array.isArray(data.notifications) ? data.notifications : [];
                setNotifications(list);
                setUnreadNotifCount(Number(data.unreadCount || 0));
                if (notifBootstrappedKeyRef.current !== sessionKey) {
                    const seeded = new Set();
                    for (const item of list) seeded.add(String(item._id));
                    seenNotifIdsRef.current = seeded;
                    notifBootstrappedKeyRef.current = sessionKey;
                    return;
                }
                const fresh = [];
                for (const item of list) {
                    const idStr = String(item._id);
                    if (!seenNotifIdsRef.current.has(idStr)) {
                        seenNotifIdsRef.current.add(idStr);
                        fresh.push(item);
                    }
                }
                if (fresh.length > 0) {
                    setToastAlerts((prev) => [...fresh, ...prev].slice(0, 4));
                    for (const item of fresh) {
                        showNativeDesktopNotification(item, navigate);
                        setTimeout(() => {
                            setToastAlerts((prev) => prev.filter((x) => String(x._id) !== String(item._id)));
                        }, 8500);
                    }
                }
            } catch {
                /* ignore transient poll error */
            }
        };
        pollNotifications();
        const timer = setInterval(pollNotifications, 4000);
        return () => {
            cancelled = true;
            clearInterval(timer);
        };
    }, [user?.id, user?.role]);
    const requestDesktopPermission = async () => {
        if (typeof window === 'undefined' || !('Notification' in window)) return;
        try {
            const perm = await Notification.requestPermission();
            setNotifPermission(perm);
            if (perm === 'granted') {
                await showNativeDesktopNotification({
                    _id: `enabled-${Date.now()}`,
                    title: 'befhue. Laptop Alerts Enabled',
                    body: 'You will now get laptop notifications for uploads, editor reviews, approvals & reworks.',
                    route: defaultPageForRole(user?.role)
                }, navigate);
            }
        } catch {
            setNotifPermission(getDesktopNotificationPermission());
        }
    };
    const markNotificationsRead = async () => {
        setUnreadNotifCount(0);
        setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
        try {
            await api('/api/notifications/read-all', { method: 'POST' });
        } catch {
            /* ignore transient read error */
        }
    };
    const dismissToast = (id) => setToastAlerts((prev) => prev.filter((item) => String(item._id) !== String(id)));
    useEffect(() => {
        document.documentElement.classList.add('dark');
        document.body.classList.add('dark');
        try { localStorage.setItem('frameflow_theme', 'dark'); } catch { /* ignore storage errors */ }
    }, []);
    useEffect(() => {
        if (inviteToken || !user?.role) return;
        const allowed = ALLOWED_PAGES_BY_ROLE[user.role] || ['dashboard'];
        const fallback = defaultPageForRole(user.role);
        if (!allowed.includes(page)) {
            setPage(fallback);
            window.location.hash = `/${fallback}`;
        }
    }, [user, page, inviteToken]);
    const logout = () => { localStorage.removeItem('frameflow_token'); localStorage.removeItem('frameflow_user'); setUser(null) };
    const switchRole = async (nextRole) => {
        if (switchingRole || !nextRole || nextRole === user?.role) return;
        setSwitchingRole(true);
        try {
            const data = await api('/api/auth/switch-role', { method: 'POST', body: JSON.stringify({ role: nextRole }) });
            localStorage.setItem('frameflow_token', data.token);
            localStorage.setItem('frameflow_user', JSON.stringify(data.user));
            const startPage = defaultPageForRole(data.user.role);
            setUser(data.user);
            setPage(startPage);
            window.location.hash = `/${startPage}`;
        } catch {
            /* keep current session on error */
        } finally {
            setSwitchingRole(false);
        }
    };
    useEffect(() => {
        const onUnauthorized = () => {
            localStorage.removeItem('frameflow_token');
            localStorage.removeItem('frameflow_user');
            setUser(null);
        };
        window.addEventListener('frameflow:unauthorized', onUnauthorized);
        return () => window.removeEventListener('frameflow:unauthorized', onUnauthorized);
    }, []);
    if (inviteToken) {
        return <InviteAccept
            token={inviteToken}
            currentUser={user}
            onLogoutForInvite={logout}
            onComplete={(next) => {
                const startPage = defaultPageForRole(next.role);
                setInviteToken('');
                setUser(next);
                setPage(startPage);
                window.location.hash = `/${startPage}`;
            }}
            onBackToLogin={() => {
                const fallbackPage = defaultPageForRole(user?.role);
                setInviteToken('');
                setPage(fallbackPage);
                window.location.hash = user ? `/${fallbackPage}` : '';
            }}
        />;
    }
    if (!user) return <Login onLogin={(next) => { const startPage = defaultPageForRole(next.role); setUser(next); setPage(startPage); window.location.hash = `/${startPage}`; }} />;
    return <Shell user={user} onLogout={logout} page={page} onNavigate={navigate} onSwitchRole={switchRole} switchingRole={switchingRole} notifications={notifications} unreadNotifCount={unreadNotifCount} toastAlerts={toastAlerts} onDismissToast={dismissToast} notifPermission={notifPermission} onRequestDesktopPermission={requestDesktopPermission} onMarkNotificationsRead={markNotificationsRead}>
        {busy && <div className="busy">Working…</div>}
        {user.role === 'admin' && <AdminView onBusy={setBusy} page={page} user={user} onUserUpdate={setUser} onNavigate={navigate} />}
        {user.role === 'project_manager' && <ProjectManagerView onBusy={setBusy} page={page} user={user} onUserUpdate={setUser} onNavigate={navigate} />}
        {user.role === 'editor' && <EditorView onBusy={setBusy} page={page} user={user} onUserUpdate={setUser} onNavigate={navigate} />}
        {user.role === 'client' && <ClientView onBusy={setBusy} page={page} user={user} onUserUpdate={setUser} onNavigate={navigate} />}
    </Shell>;
}
