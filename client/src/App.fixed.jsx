import { useEffect, useRef, useState } from 'react';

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

const money = (value) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(value || 0);
const statusClass = (status) => status?.toLowerCase().replaceAll(' ', '-');
const statusLabel = (status) => status === 'Revision Requested' ? 'Rework' : status;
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
        <div className="login-shell">
            <section className="login-visual"><BrandLogo /><div><p className="eyebrow">PRIVATE CREATOR NETWORK</p><h1>Great edits deserve<br />a great workflow.</h1><p>Claim, create, review and get paid — all in one focused workspace.</p></div></section>
            <section className="login-panel">
                <div className="login-card">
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
                                <span>Role: <strong>{invite.role === 'admin' ? 'Admin' : invite.roleType}</strong></span>
                                <small>{invite.email}</small>
                            </div>
                            <button type="button" className="primary full" onClick={onLogoutForInvite}>Sign out &amp; Accept invite <span>→</span></button>
                            <button type="button" className="login-text-button" onClick={onBackToLogin}>Return to workspace</button>
                        </>
                    ) : (
                        <form onSubmit={submit} className="invite-accept-form">
                            <h2>Create your {invite.role === 'admin' ? 'Admin' : invite.roleType} account</h2>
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
    const email = (params.get('email') || '').trim();
    const rawRole = (params.get('role') || '').toLowerCase();
    return {
        email,
        role: rawRole === 'editor' ? 'editor' : 'admin'
    };
}

function Login({ onLogin }) {
    const [role, setRole] = useState(() => getInitialLoginPrefill().role);
    const [flow, setFlow] = useState('login');
    const [form, setForm] = useState(() => ({ email: getInitialLoginPrefill().email, otp: '' }));
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [busy, setBusy] = useState(false);

    const selectRole = (nextRole) => {
        setRole(nextRole);
        setError('');
        setNotice('');
    };

    const submit = async (event) => {
        event.preventDefault();
        setError('');
        setNotice('');
        setBusy(true);
        try {
            if (flow === 'loginVerify') {
                const data = await api('/api/auth/login/otp/verify', { method: 'POST', body: JSON.stringify({ email: form.email, otp: form.otp, role }) });
                localStorage.setItem('frameflow_token', data.token);
                localStorage.setItem('frameflow_user', JSON.stringify(data.user));
                onLogin(data.user);
                return;
            }
            const data = await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ email: form.email, role }) });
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
            const data = await api('/api/auth/login/otp/resend', { method: 'POST', body: JSON.stringify({ email: form.email, role }) });
            setNotice(data.message);
        } catch (err) { setError(err.message); }
    };

    const eyebrow = flow === 'loginVerify' ? 'LOGIN VERIFICATION' : 'WELCOME BACK';
    const heading = flow === 'loginVerify' ? 'Enter login OTP' : 'Sign in with Email OTP';
    const submitLabel = flow === 'loginVerify' ? 'Verify & Sign in' : 'Send login OTP';

    return <div className="login-shell">
        <section className="login-visual"><BrandLogo /><div><p className="eyebrow">PRIVATE CREATOR NETWORK</p><h1>Great edits deserve<br />a great workflow.</h1><p>Claim, create, review and get paid — all in one focused workspace.</p></div></section>
        <section className="login-panel">
            <form className="login-card" onSubmit={submit}>
                <div className="mobile-brand"><BrandLogo compact /></div>
                <p className="eyebrow">{eyebrow}</p>
                <h2>{heading}</h2>
                {flow === 'login' && <div className="role-selector" aria-label="Account type">
                    <button type="button" className={role === 'admin' ? 'active' : ''} onClick={() => selectRole('admin')}><span>♙</span> Admin</button>
                    <button type="button" className={role === 'editor' ? 'active' : ''} onClick={() => selectRole('editor')}><span>▶</span> Editor</button>
                </div>}
                {error && <div className="alert">{error}</div>}
                {notice && <div className="login-notice" role="status">{notice}</div>}
                {flow === 'login' && (
                    <label>Email address<input type="email" autoComplete="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required /><span className="field-hint">No password needed — we will send a 6-digit OTP to your email.</span></label>
                )}
                {flow === 'loginVerify' && <label>6-digit code<input inputMode="numeric" autoComplete="one-time-code" autoFocus pattern="[0-9]{6}" maxLength={6} value={form.otp} onChange={(e) => setForm({ ...form, otp: e.target.value.replace(/\D/g, '').slice(0, 6) })} required /></label>}
                <button className="primary full" type="submit" disabled={busy}>{busy ? 'Please wait…' : submitLabel} <span>→</span></button>
                {flow === 'loginVerify' && <button className="login-text-button" type="button" onClick={resendLoginCode}>Resend login OTP</button>}
                {flow === 'login' && <p className="login-hint">Accounts are created by your workspace Admin.</p>}
                {flow === 'loginVerify' && <p className="login-hint">OTP sent to {form.email}. <button className="login-text-button" type="button" onClick={() => { setFlow('login'); setError(''); setNotice(''); }}>Back to sign in</button></p>}
            </form>
        </section>
    </div>;
}

function Shell({ user, onLogout, page, onNavigate, dark, onToggleTheme, children }) {
    const items = user.role === 'admin'
        ? [['dashboard', '◫', 'Dashboard', 'Home'], ['projects', '▣', 'Projects', 'Projects'], ['review', '✓', 'Review queue', 'Review'], ['editors', '♙', 'Editors', 'Editors'], ['create-user', '+', 'Create user', 'Create'], ['payments', '₹', 'Payments', 'Payouts'], ['settings', '⚙', 'Admin details', 'Admins']]
        : user.role === 'editor'
            ? [['marketplace', '◫', 'Marketplace', 'Market'], ['projects', '▣', 'My projects', 'Projects'], ['wallet', '◉', 'Wallet', 'Wallet'], ['settings', '⚙', 'My details', 'Details']]
            : [['dashboard', '◫', 'Dashboard', 'Home'], ['projects', '▣', 'Projects', 'Projects'], ['review', '✓', 'Approvals', 'Approvals']];
    return <div className="app-shell">
        <aside className="sidebar"><div className="brand"><BrandLogo compact /></div>
            <nav>{items.map(([key, icon, label, shortLabel]) => (
                <button key={key} className={page === key ? 'active' : ''} onClick={() => onNavigate(key)}>
                    <span className="nav-icon">{icon}</span>
                    <em className="nav-label-full">{label}</em>
                    <em className="nav-label-short">{shortLabel}</em>
                </button>
            ))}</nav>
            <div className="sidebar-bottom"><button className="theme-button" onClick={onToggleTheme}>{dark ? '☀' : '◐'} <span>{dark ? 'Light mode' : 'Dark mode'}</span></button><div className="profile"><div className="avatar">{user.name?.charAt(0)}</div><div><strong>{user.name}</strong><small>{user.role}</small></div><button onClick={onLogout}>↪</button></div></div>
        </aside><main className="main">
            <div className="mobile-topbar">
                <div className="mobile-topbar-brand">
                    <BrandLogo compact />
                    <div>
                        <small>{user.name} · {user.role}</small>
                    </div>
                </div>
                <div className="mobile-topbar-actions">
                    <button type="button" className="mobile-icon-btn" aria-label="Toggle theme" onClick={onToggleTheme}>{dark ? '☀' : '◐'}</button>
                    <button type="button" className="mobile-icon-btn" aria-label="Sign out" onClick={onLogout}>↪</button>
                </div>
            </div>
            {children}
        </main>
    </div>;
}

function Header({ title, subtitle, action }) {
    return <header className="topbar"><div><p className="eyebrow">BEFHUE. WORKSPACE</p><h1>{title}</h1>{subtitle && <p>{subtitle}</p>}</div>{action}</header>;
}

function ProjectChatModal({ project, currentUser, onClose }) {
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

    const partnerName = currentUser?.role === 'admin'
        ? (project.assignedEditor?.name || 'Assigned Editor')
        : 'Admin';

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
            const created = await api(`/api/projects/${project._id}/messages`, { method: 'POST', body });
            setMessages((prev) => [...prev, created]);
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
                        <p className="eyebrow">PRIVATE PROJECT CHAT</p>
                        <h2 id="chat-title">{project.name}</h2>
                        <small>Private conversation with {partnerName}</small>
                    </div>
                    <button type="button" className="payout-close" aria-label="Close chat" disabled={sending} onClick={onClose}>×</button>
                </div>
                {chatError && <div className="alert">{chatError}</div>}
                <div className="chat-messages">
                    {loading ? (
                        <div className="chat-empty">Loading messages…</div>
                    ) : messages.length === 0 ? (
                        <div className="chat-empty">Private chat with {partnerName}. Send a message or voice note to coordinate this edit.</div>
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
                            placeholder={`Message ${partnerName}…`}
                            value={text}
                            disabled={sending || recording}
                            onChange={(e) => setText(e.target.value)}
                        />
                        <button type="submit" className="primary" disabled={sending || recording || (!text.trim() && !audioBlob)}>
                            {sending ? 'Sending…' : 'Send →'}
                        </button>
                    </div>
                </form>
            </section>
        </div>
    );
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
        <div className="card-head"><span className={`status ${statusClass(project.status)}`}>{statusLabel(project.status)}</span><strong>{money(project.amount)}</strong></div>
        <p className="client-name">{project.clientName}</p><h3>{project.name}</h3><p className="description">{project.description}</p>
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
                <span>✓ {project.status === 'Completed' ? 'Completed & credited' : project.status === 'Admin Approved' ? 'Admin approved · awaiting client' : 'Sent to Admin for review'}</span>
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
            {countdown.expired && <small className="countdown-expired-note">00:00:00 reached — contact admin to extend deadline.</small>}
            <div className="card-footer-actions">
                {onViewDetails && <button type="button" className="secondary compact" onClick={() => onViewDetails(project)}>Details</button>}
                {onOpenChat && <button type="button" className="secondary compact" onClick={() => onOpenChat(project)}>💬 Chat with Admin</button>}
            </div>
        </>}
        {isSubmittedOrDone && (
            <div className="card-footer-actions">
                {onViewDetails && <button type="button" className="secondary compact" onClick={() => onViewDetails(project)}>Details</button>}
                {onOpenChat && <button type="button" className="secondary compact" onClick={() => onOpenChat(project)}>💬 Chat with Admin</button>}
            </div>
        )}
    </article>;
}

function EditorView({ onBusy, page, user, onUserUpdate, onNavigate }) {
    const [projects, setProjects] = useState([]);
    const [submissions, setSubmissions] = useState([]);
    const [wallet, setWallet] = useState(null);
    const [submittingId, setSubmittingId] = useState(null);
    const [receivingId, setReceivingId] = useState(null);
    const [walletPreview, setWalletPreview] = useState(null);
    const [selectedProject, setSelectedProject] = useState(null);
    const [chatProject, setChatProject] = useState(null);
    const [modalLink, setModalLink] = useState('');
    const [modalError, setModalError] = useState('');
    const [nowMs, setNowMs] = useState(() => Date.now());
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [filter, setFilter] = useState('All');
    const [profile, setProfile] = useState({ name: user?.name || '', email: user?.email || '', phone: user?.phone || '', roleType: user?.roleType || 'Editor' });
    const [profileStatus, setProfileStatus] = useState('');
    const profileLoadedRef = useRef(false);

    const failCountRef = useRef(0);
    const load = async (silent = false) => {
        try {
            const [p, s, w, me] = await Promise.all([api('/api/projects'), api('/api/submissions'), api('/api/wallet'), api('/api/me')]);
            failCountRef.current = 0;
            setProjects(p);
            setSubmissions(s);
            setWallet(w);
            if (me && !profileLoadedRef.current) {
                profileLoadedRef.current = true;
                setProfile({ name: me.name || '', email: me.email || '', phone: me.phone || '', roleType: me.roleType || 'Editor' });
            }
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
        loadRef.current(false);
    }, [page]);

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
            setNotice(`Submitted "${project.name}" — sent to Admin for review.`);
            return true;
        }
        catch (err) {
            if (fromModal) setModalError(err.message);
            setError(err.message);
            return false;
        }
        finally { setSubmittingId(null); }
    };
    const receive = async (payout) => {
        setReceivingId(payout._id);
        try { await api(`/api/payouts/${payout._id}/received`, { method: 'POST', body: '{}' }); await load(); }
        catch (err) { setError(err.message); }
        finally { setReceivingId(null); }
    };

    const openProjects = projects.filter((project) => project.status === 'Open');
    const mine = projects.filter((project) => project.status !== 'Open');
    const filtered = filter === 'All' ? mine : filter === 'Submitted' ? mine.filter((project) => ['Submitted', 'Revision Requested'].includes(project.status)) : mine.filter((project) => project.status === filter);
    const walletTransactions = wallet?.transactions || [];
    const walletPayments = wallet?.payments || [];
    const totalCredits = walletTransactions.filter((item) => item.type === 'credit').reduce((sum, item) => sum + item.amount, 0);
    const totalPayouts = walletTransactions.filter((item) => item.type === 'payout').reduce((sum, item) => sum + item.amount, 0);
    const pendingPayouts = walletPayments.filter((item) => item.status === 'pending');
    const pendingAmount = pendingPayouts.reduce((sum, item) => sum + item.amount, 0);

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
            {openProjects.length > 0 && <div className="marketplace-alert" role="alert"><span className="alert-bell">🔔</span><div><strong>{openProjects.length} new project{openProjects.length === 1 ? '' : 's'} available</strong><p>Open Details to review brief, footage &amp; deadline before accepting.</p></div><b>{openProjects.length}</b></div>}
            <div className="market-summary"><div><small>Available projects</small><strong>{openProjects.length}</strong></div><div><small>My active work</small><strong>{mine.filter((project) => project.status !== 'Completed').length}</strong></div><div><small>Completed</small><strong>{mine.filter((project) => project.status === 'Completed').length}</strong></div></div>
            <div className="section-head"><div><p className="eyebrow">AVAILABLE NOW</p><h2>Open projects <span>{openProjects.length}</span></h2></div></div>
            <div className="project-grid">{openProjects.map((project) => <ProjectCard key={project._id} project={project} nowMs={nowMs} onViewDetails={(p) => { setModalLink(''); setModalError(''); setSelectedProject(p); }} />)}{openProjects.length === 0 && <div className="empty">No open projects right now.</div>}</div>
        </>}
        {page === 'projects' && <>
            <Header title="My projects" subtitle="Track submissions, live countdown timers, and completed work." />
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
        {page === 'wallet' && <>
            <Header title="Wallet & payments" subtitle="Track approved earnings, inspect payout proofs, and confirm payments." />
            {!wallet ? <div className="empty wallet-empty-card"><strong>Loading wallet…</strong><p>Fetching your balance and payment records.</p></div> : <>
                <section className="wallet-hero-grid">
                    <div className="balance-card wallet-balance-hero">
                        <div className="balance-card-top">
                            <span className="eyebrow">AVAILABLE BALANCE</span>
                            <span className="balance-live-pill">● Live</span>
                        </div>
                        <strong>{money(wallet.balance)}</strong>
                        <p className="balance-sub">{pendingPayouts.length > 0 ? `${pendingPayouts.length} payout${pendingPayouts.length === 1 ? '' : 's'} awaiting your confirmation` : '✓ Updated in real time after approvals'}</p>
                    </div>
                    <div className="wallet-metrics-grid">
                        <article className="wallet-metric-card metric-credit">
                            <small>Total earned</small>
                            <strong>{money(totalCredits)}</strong>
                            <span>{walletTransactions.filter((item) => item.type === 'credit').length} approved project{walletTransactions.filter((item) => item.type === 'credit').length === 1 ? '' : 's'}</span>
                        </article>
                        <article className="wallet-metric-card metric-payout">
                            <small>Payouts received</small>
                            <strong>{money(totalPayouts)}</strong>
                            <span>{walletPayments.filter((item) => item.status === 'received').length} confirmed transfer{walletPayments.filter((item) => item.status === 'received').length === 1 ? '' : 's'}</span>
                        </article>
                        <article className="wallet-metric-card metric-pending">
                            <small>Pending confirmation</small>
                            <strong>{money(pendingAmount)}</strong>
                            <span>{pendingPayouts.length ? 'Confirm below after checking bank' : 'All payouts settled'}</span>
                        </article>
                    </div>
                </section>

                <div className="section-head"><div><p className="eyebrow">PAYOUT SCREENSHOTS</p><h2>Payment confirmations <span>{walletPayments.length}</span></h2></div></div>
                {walletPayments.length === 0 ? (
                    <div className="empty wallet-empty-card">
                        <strong>No payout screenshots yet</strong>
                        <p>When an admin sends a payout and uploads proof, it will appear here for you to confirm.</p>
                    </div>
                ) : (
                    <div className="payment-list wallet-payment-grid">
                        {walletPayments.map((payment) => (
                            <article className={`payment-row wallet-payment-card ${payment.status === 'pending' ? 'is-pending' : ''}`} key={payment._id}>
                                {payment.screenshotUrl ? (
                                    <button type="button" className="payment-thumb-btn" title="View payout screenshot" onClick={() => setWalletPreview(payment)}>
                                        <img src={payment.screenshotUrl} alt="Payment screenshot" />
                                        <span>View</span>
                                    </button>
                                ) : (
                                    <div className="payment-thumb-placeholder" aria-hidden="true">₹</div>
                                )}
                                <div className="wallet-payment-info">
                                    <div className="wallet-payment-head">
                                        <strong>{money(payment.amount)}</strong>
                                        <span className={`status ${payment.status === 'received' ? 'completed' : 'submitted'}`}>{payment.status === 'received' ? 'Received' : 'Pending confirmation'}</span>
                                    </div>
                                    <small>{new Date(payment.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}{payment.upiTransactionId ? ` · UPI ID: ${payment.upiTransactionId}` : ''}{payment.receivedAt ? ` · Confirmed ${new Date(payment.receivedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}` : ''}</small>
                                </div>
                                <div className="wallet-payment-actions">
                                    {payment.screenshotUrl && <button type="button" className="secondary compact" onClick={() => setWalletPreview(payment)}>Receipt</button>}
                                    {payment.status === 'pending' && <button type="button" className="primary compact" disabled={receivingId === payment._id} onClick={() => receive(payment)}>{receivingId === payment._id ? 'Confirming…' : 'Confirm received ✓'}</button>}
                                </div>
                            </article>
                        ))}
                    </div>
                )}

                <div className="section-head"><div><p className="eyebrow">LEDGER</p><h2>Transaction history <span>{walletTransactions.length}</span></h2></div></div>
                <div className="table-card">
                    <table>
                        <thead><tr><th>Date</th><th>Project / Description</th><th>Type</th><th>Amount</th></tr></thead>
                        <tbody>
                            {walletTransactions.length === 0 ? (
                                <tr><td colSpan="4" className="table-empty-cell">No wallet transactions yet. Complete an approved project to receive earnings here.</td></tr>
                            ) : (
                                walletTransactions.map((item) => (
                                    <tr key={item._id}>
                                        <td>{new Date(item.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}</td>
                                        <td><strong>{item.project?.name || (item.type === 'payout' ? 'Manual bank / UPI payout' : 'Wallet credit')}</strong></td>
                                        <td><span className={`status ${item.type === 'credit' ? 'completed' : 'admin-approved'}`}>{item.type === 'credit' ? 'Credit' : 'Payout'}</span></td>
                                        <td><strong className={item.type === 'credit' ? 'tx-credit' : 'tx-payout'}>{item.type === 'credit' ? '+' : '-'}{money(item.amount)}</strong></td>
                                    </tr>
                                ))
                            )}
                        </tbody>
                    </table>
                </div>
            </>}
            {walletPreview && <div className="payout-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) setWalletPreview(null); }}>
                <section className="payout-dialog payout-preview-dialog" role="dialog" aria-modal="true" aria-labelledby="wallet-preview-title">
                    <div className="payout-dialog-heading">
                        <div><p className="eyebrow">PAYOUT PROOF</p><h2 id="wallet-preview-title">{money(walletPreview.amount)}</h2><small>{walletPreview.status === 'received' ? 'Confirmed received' : 'Pending your confirmation'}</small></div>
                        <button type="button" className="payout-close" aria-label="Close receipt preview" onClick={() => setWalletPreview(null)}>×</button>
                    </div>
                    <img className="payout-preview-image" src={walletPreview.screenshotUrl} alt="Payout proof screenshot" />
                </section>
            </div>}
        </>}
        {page === 'settings' && <>
            <Header title="My details" subtitle="Manage your name, email, WhatsApp number, and specialty." />
            <div className="settings-grid">
                <form className="settings-card" onSubmit={async (event) => {
                    event.preventDefault();
                    setProfileStatus('Saving…');
                    try {
                        const updated = await api('/api/me', { method: 'PATCH', body: JSON.stringify(profile) });
                        const nextUser = { id: updated._id, name: updated.name, email: updated.email, phone: updated.phone || '', role: updated.role, roleType: updated.roleType || 'Editor' };
                        localStorage.setItem('frameflow_user', JSON.stringify(nextUser));
                        if (onUserUpdate) onUserUpdate(nextUser);
                        setProfile({ name: updated.name || '', email: updated.email || '', phone: updated.phone || '', roleType: updated.roleType || 'Editor' });
                        setProfileStatus('Your details saved successfully.');
                    } catch (e) { setProfileStatus(e.message); }
                }}>
                    <div className="settings-heading">
                        <div className="avatar large">{profile.name?.charAt(0)?.toUpperCase() || 'E'}</div>
                        <div><p className="eyebrow">USER INFORMATION</p><h2>Contact &amp; profile</h2></div>
                    </div>
                    <label>Full name<input required value={profile.name} onChange={(e) => setProfile({ ...profile, name: e.target.value })} /></label>
                    <label>Email address<input required type="email" value={profile.email} onChange={(e) => setProfile({ ...profile, email: e.target.value })} /></label>
                    <label>WhatsApp / Phone number<input required type="tel" value={profile.phone} onChange={(e) => setProfile({ ...profile, phone: e.target.value })} placeholder="919876543210" /></label>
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
                    {profileStatus && <div className="settings-status">{profileStatus}</div>}
                    <div className="settings-actions"><button className="primary" type="submit">Save my details</button></div>
                </form>
                <aside className="notification-card">
                    <p className="eyebrow">ACCOUNT STATUS</p>
                    <h2>Notification channels</h2>
                    <div className="channel-row"><span>✉</span><div><strong>Email</strong><small>{profile.email || 'Not set'}</small></div></div>
                    <div className="channel-row"><span>◉</span><div><strong>WhatsApp</strong><small>{profile.phone || 'Not set'}</small></div></div>
                    <div className="channel-row"><span>✂</span><div><strong>Specialty</strong><small>{profile.roleType || 'Editor'}</small></div></div>
                </aside>
            </div>
        </>}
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
                        <strong className="project-detail-amount">{money(activeProject.amount)}</strong>
                    </div>
                    {activeProject.status === 'Revision Requested' && (modalSubmission?.comment || modalSubmission?.voiceNoteUrl) && (
                        <div className="revision-note">
                            <strong>⚠ Admin Rework feedback:</strong> {modalSubmission.comment || 'Listen to the voice message below.'}
                            {modalSubmission.voiceNoteUrl && <audio className="voice-player" controls src={modalSubmission.voiceNoteUrl} preload="metadata" />}
                        </div>
                    )}
                    <div className={`countdown-banner ${isAlreadySubmitted ? 'is-submitted' : modalCountdown.expired ? 'is-expired' : modalCountdown.urgent ? 'is-urgent' : ''}`}>
                        <span>{isAlreadySubmitted ? `✓ ${activeProject.status}` : modalCountdown.expired ? '⚠ Deadline ended' : activeProject.status === 'Open' ? '◷ Time given until deadline' : '◷ Reverse countdown'}</span>
                        <strong>{isAlreadySubmitted ? formatDeadline(activeProject.deadline) : modalCountdown.label}</strong>
                    </div>
                    <dl className="editor-detail-grid">
                        <div><dt>Deadline</dt><dd>{formatDeadline(activeProject.deadline)}</dd></div>
                        <div><dt>Payout</dt><dd>{money(activeProject.amount)}</dd></div>
                    </dl>
                    <div className="project-detail-brief">
                        <strong>Project brief</strong>
                        <p>{activeProject.description}</p>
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
                            <button type="button" className="secondary" onClick={() => { const target = activeProject; setSelectedProject(null); setChatProject(target); }}>💬 Chat with Admin</button>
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
    const [projects, setProjects] = useState([]); const [submissions, setSubmissions] = useState([]); const [editors, setEditors] = useState([]); const [admins, setAdmins] = useState([]); const [invites, setInvites] = useState([]); const [payments, setPayments] = useState([]); const [dashboard, setDashboard] = useState(null); const [showForm, setShowForm] = useState(false); const [error, setError] = useState(''); const [accountNotice, setAccountNotice] = useState('');
    const [createUserModal, setCreateUserModal] = useState(null);
    const [userPageForm, setUserPageForm] = useState({
        mode: 'invite',
        role: 'editor',
        name: '',
        email: '',
        phone: '',
        roleType: 'Editor',
        password: '',
        generatedLink: '',
        emailSent: false,
        copied: false,
        error: '',
        submitting: false
    });
    const [managingAdminId, setManagingAdminId] = useState(null);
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
            const [p, s, ed, ad, inv, pay, dash, me] = await Promise.all([
                api('/api/projects'),
                api('/api/submissions'),
                api('/api/admin/editors'),
                api('/api/admin/admins'),
                api('/api/admin/invites'),
                api('/api/admin/payments'),
                api('/api/admin/dashboard'),
                api('/api/me')
            ]);
            failCountRef.current = 0;
            setProjects(p);
            setSubmissions(s);
            setEditors(ed);
            setAdmins(ad);
            setInvites(inv);
            setPayments(pay);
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
    const goToCreateUser = (role = 'editor', mode = 'invite', prefillEmail = '') => {
        setAccountNotice('');
        setUserPageForm({
            mode,
            role,
            name: '',
            email: prefillEmail,
            phone: '',
            roleType: 'Editor',
            password: '',
            generatedLink: '',
            emailSent: false,
            copied: false,
            error: '',
            submitting: false
        });
        onNavigate('create-user');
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
        const targetRole = userPageForm.role === 'admin' ? 'admin' : 'editor';
        setUserPageForm((prev) => ({ ...prev, submitting: true, error: '', copied: false }));
        try {
            if (userPageForm.mode === 'invite') {
                const res = await api('/api/admin/invites', {
                    method: 'POST',
                    body: JSON.stringify({
                        ...(userPageForm.name.trim() ? { name: userPageForm.name.trim() } : {}),
                        email: userPageForm.email,
                        role: targetRole,
                        ...(targetRole === 'editor' ? { roleType: userPageForm.roleType } : {})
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
            const endpoint = targetRole === 'admin' ? '/api/admin/admins' : '/api/admin/editors';
            const payload = {
                name: userPageForm.name,
                email: userPageForm.email,
                phone: userPageForm.phone,
                ...(targetRole === 'editor' ? { roleType: userPageForm.roleType } : {}),
                ...(userPageForm.password ? { password: userPageForm.password } : {})
            };
            const created = await api(endpoint, { method: 'POST', body: JSON.stringify(payload) });
            const emailNote = created.emailSent
                ? 'Welcome email with login link sent!'
                : created.emailError
                    ? `Welcome email could not be sent (${created.emailError}), but they can still sign in with Email OTP.`
                    : 'They can sign in immediately with Email OTP.';
            setAccountNotice(`${targetRole === 'admin' ? 'Admin' : 'Editor'} account created for ${created.name} (${created.email}). ${emailNote}`);
            setUserPageForm((prev) => ({ ...prev, name: '', email: '', phone: '', password: '', submitting: false, error: '' }));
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
        const targetRole = createUserModal.role === 'admin' ? 'admin' : 'editor';
        setCreateUserModal((prev) => prev ? { ...prev, submitting: true, error: '', copied: false } : prev);
        try {
            if (createUserModal.mode === 'invite') {
                const res = await api('/api/admin/invites', {
                    method: 'POST',
                    body: JSON.stringify({
                        ...(createUserModal.name.trim() ? { name: createUserModal.name.trim() } : {}),
                        email: createUserModal.email,
                        role: targetRole,
                        ...(targetRole === 'editor' ? { roleType: createUserModal.roleType } : {})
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
            const endpoint = targetRole === 'admin' ? '/api/admin/admins' : '/api/admin/editors';
            const payload = {
                name: createUserModal.name,
                email: createUserModal.email,
                phone: createUserModal.phone,
                ...(targetRole === 'editor' ? { roleType: createUserModal.roleType } : {}),
                ...(createUserModal.password ? { password: createUserModal.password } : {})
            };
            const created = await api(endpoint, { method: 'POST', body: JSON.stringify(payload) });
            setCreateUserModal(null);
            const emailNote = created.emailSent
                ? 'Welcome email with login link sent!'
                : created.emailError
                    ? `Welcome email failed (${created.emailError}), but they can still sign in with Email OTP.`
                    : 'They can sign in immediately with Email OTP.';
            setAccountNotice(`${targetRole === 'admin' ? 'Admin' : 'Editor'} account created for ${created.name} (${created.email}). ${emailNote}`);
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
    const manageAdmin = async (adminItem) => {
        const nextActive = !adminItem.active;
        const action = nextActive ? 'activate' : 'deactivate';
        if (!window.confirm(`${action[0].toUpperCase()}${action.slice(1)} ${adminItem.name}'s admin account?`)) return;
        setManagingAdminId(adminItem._id);
        try {
            const updated = await api(`/api/admin/admins/${adminItem._id}`, { method: 'PATCH', body: JSON.stringify({ active: nextActive }) });
            setAdmins((current) => current.map((item) => item._id === updated._id ? updated : item));
        } catch (e) { setError(e.message); }
        finally { setManagingAdminId(null); }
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
    const saveProfile = async (event) => { event.preventDefault(); setProfileStatus('Saving…'); try { const updated = await api('/api/me', { method: 'PATCH', body: JSON.stringify(profile) }); const nextUser = { id: updated._id, name: updated.name, email: updated.email, phone: updated.phone || '', role: updated.role }; localStorage.setItem('frameflow_user', JSON.stringify(nextUser)); onUserUpdate(nextUser); setProfile({ name: updated.name || '', email: updated.email || '', phone: updated.phone || '' }); setProfileStatus('Admin details saved successfully.'); } catch (e) { setProfileStatus(e.message); } };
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
        {page === 'dashboard' && <><Header title={`${getTimeGreeting()}, ${user?.name || 'Admin'}`} subtitle="A complete overview of projects, reviews and team activity." action={<div className="dashboard-actions"><span className="live-clock">◷ {liveTime}</span><button type="button" className="secondary" onClick={() => goToCreateUser('editor', 'invite')}>+ Create user</button><button type="button" className="primary" onClick={() => openProjectForm()}>+ New project</button></div>} />
            {submissions.filter((s) => s.status === 'Submitted').length > 0 && (
                <div className="marketplace-alert review-alert" role="alert">
                    <span className="alert-bell">✓</span>
                    <div>
                        <strong>{submissions.filter((s) => s.status === 'Submitted').length} video submission{submissions.filter((s) => s.status === 'Submitted').length === 1 ? '' : 's'} ready for review</strong>
                        <p>Review submitted Drive/YouTube links to approve or request revisions.</p>
                    </div>
                    <button type="button" className="primary compact" onClick={() => onNavigate('review')}>Open Review queue →</button>
                </div>
            )}
            {dashboard && <div className="stats">{Object.entries(dashboard.statuses).map(([name, count]) => <div className="stat" key={name}><small>{name}</small><strong>{count}</strong><span>projects</span></div>)}</div>}
            <div className="dashboard-live-grid">
                <section className="live-panel"><div className="live-panel-head"><div><p className="eyebrow">LIVE WORKSPACE</p><h2>Project activity</h2></div><span className="live-indicator"><i></i> Live</span></div><div className="live-timeline">
                    <div className="timeline-item"><span className="timeline-icon">◆</span><div><strong>Open projects</strong><p>{projects.filter((project) => project.status === 'Open').length} project(s) ready for editors</p></div><small>{projects.filter((project) => project.status === 'Open').length}</small></div>
                    <div className="timeline-item"><span className="timeline-icon">✓</span><div><strong>Pending review</strong><p>{submissions.filter((s) => s.status === 'Submitted').length} submission(s) awaiting review</p></div><small>{submissions.filter((s) => s.status === 'Submitted').length}</small></div>
                </div></section>
            </div>
        </>}
        {page === 'projects' && <><Header title="Projects" subtitle="Create, edit and track every assignment." action={<button className="primary" onClick={() => { setEditingProjectId(null); setForm({ name: '', clientName: '', footageLink: '', referenceLink: '', amount: '', description: '', deadline: '' }); setShowForm(true); }}>+ New project</button>} />{showForm && <form className="project-form" onSubmit={saveProject}><div className="form-title"><h2>{editingProjectId ? 'Edit project' : 'Create project'}</h2><button type="button" onClick={() => { setShowForm(false); setEditingProjectId(null); }}>×</button></div><div className="form-grid">
            {[['name', 'Project name'], ['clientName', 'Client name'], ['footageLink', 'Footage link'], ['referenceLink', 'Reference link'], ['amount', 'Quoted amount']].map(([key, label]) => <label key={key}>{label}<input required={key !== 'referenceLink'} type={key === 'amount' ? 'number' : 'text'} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} /></label>)}
            <label>Deadline (Date &amp; Time)<input required type="datetime-local" value={form.deadline} onChange={(e) => setForm({ ...form, deadline: e.target.value })} /></label>
            <label className="wide">Description<textarea required value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></label>
        </div><button className="primary">Publish project</button></form>}<div className="table-card"><table><thead><tr><th>Project</th><th>Client</th><th>Amount</th><th>Status</th><th>Deadline</th><th>Actions</th></tr></thead><tbody>{projects.map((project) => <tr key={project._id}><td><strong>{project.name}</strong><small>{project.assignedEditor?.name || 'Not assigned'}</small></td><td>{project.clientName}</td><td>{money(project.amount)}</td><td><span className={`status ${statusClass(project.status)}`}>{statusLabel(project.status)}</span></td><td>{formatDeadline(project.deadline)}</td>
            <td><div className="table-actions">{project.assignedEditor && <button type="button" className="secondary compact action-chat" onClick={() => setChatProject(project)}>💬 Chat</button>}<button type="button" className="secondary compact action-edit" onClick={() => editProject(project)}>✎ Edit</button><button type="button" className="secondary compact action-delete" title="Delete project" onClick={() => deleteProject(project)}>🗑 Delete</button></div></td></tr>)}</tbody></table></div></>}
        {page === 'review' && <><Header title="Review queue" subtitle="Review editor submissions, approve edits, or send voice rework." />{submissions.length === 0 ? (
            <div className="empty wallet-empty-card">
                <strong>No submissions in review queue yet</strong>
                <p>When an editor submits a finished video link, it will appear here for your review.</p>
            </div>
        ) : (
            <div className="project-grid">{submissions.map((submission) => {
                const projectStatus = submission.project?.status;
                const isCompleted = projectStatus === 'Completed';
                return <article className="review-card" key={submission._id}>
                    <div className="card-head">
                        <span className={`status ${statusClass(isCompleted ? 'Completed' : submission.status)}`}>{isCompleted ? 'Completed' : statusLabel(submission.status)}</span>
                        <strong>{money(submission.project?.amount)}</strong>
                    </div>
                    <p className="client-name">{submission.project?.clientName || 'Client'}</p>
                    <h3>{submission.project?.name || 'Untitled project'}</h3>
                    <div className="review-meta">
                        <span>Editor: <strong>{submission.editor?.name || 'Editor'}</strong></span>
                        <small>Submitted {formatDeadline(submission.createdAt)}</small>
                    </div>
                    {submission.status === 'Revision Requested' && (submission.comment || submission.voiceNoteUrl) && (
                        <div className="revision-note">
                            <strong>Rework feedback:</strong> {submission.comment || 'Voice rework sent'}
                            {submission.voiceNoteUrl && <audio className="voice-player" controls src={submission.voiceNoteUrl} preload="metadata" />}
                        </div>
                    )}
                    <a className="video-link" href={submission.link} target="_blank" rel="noreferrer">Open final video ↗</a>
                    <button type="button" className="secondary compact review-chat-btn" onClick={() => setChatProject(projects.find((p) => p._id === submission.project?._id) || { ...submission.project, assignedEditor: submission.editor })}>💬 Chat with {submission.editor?.name || 'Editor'}</button>
                    {submission.status === 'Submitted' && (
                        <div className="button-row">
                            <button type="button" className="secondary" onClick={() => review(submission, 'revision')}>Rework</button>
                            <button type="button" className="primary" onClick={() => review(submission, 'approve')}>Approve edit</button>
                        </div>
                    )}
                    {submission.status === 'Approved' && !isCompleted && (
                        <div className="button-row">
                            <button type="button" className="primary" onClick={() => approveClient(submission)}>Mark client approved (Credit wallet)</button>
                        </div>
                    )}
                    {submission.status === 'Revision Requested' && (
                        <div className="review-status-note">Waiting for editor to upload rework</div>
                    )}
                    {isCompleted && (
                        <div className="countdown-banner is-submitted"><span>✓ Wallet credited</span><strong>Completed</strong></div>
                    )}
                </article>;
            })}</div>
        )}</>}
        {page === 'editors' && <><Header title="Editor management" subtitle="Manage your freelance team, active assignments, and account status." action={<button type="button" className="primary" onClick={() => goToCreateUser('editor', 'invite')}>+ Create editor</button>} /><div className="editor-grid">{sortedEditors.map((editor) => {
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
        })}</div></>}
        {page === 'create-user' && <>
            <Header title="Create user" subtitle="Generate invite links or create new Admin and Editor accounts." />
            <div className="settings-grid create-user-grid">
                <section className="settings-card create-user-card">
                    <div className="settings-heading">
                        <div className="avatar large">+</div>
                        <div>
                            <p className="eyebrow">USER ONBOARDING</p>
                            <h2>{userPageForm.mode === 'invite' ? 'Generate invite link' : userPageForm.role === 'admin' ? 'Create admin account' : 'Create editor account'}</h2>
                        </div>
                    </div>
                    <div className="invite-mode-tabs" role="tablist" aria-label="Create user method">
                        <button type="button" className={userPageForm.mode === 'invite' ? 'active' : ''} disabled={userPageForm.submitting} onClick={() => setUserPageForm((prev) => ({ ...prev, mode: 'invite', error: '', generatedLink: '' }))}>Invite link</button>
                        <button type="button" className={userPageForm.mode === 'direct' ? 'active' : ''} disabled={userPageForm.submitting} onClick={() => setUserPageForm((prev) => ({ ...prev, mode: 'direct', error: '', generatedLink: '' }))}>Create directly</button>
                    </div>
                    <div className="role-selector create-user-role-tabs" aria-label="User role">
                        <button type="button" className={userPageForm.role === 'admin' ? 'active' : ''} disabled={userPageForm.submitting} onClick={() => setUserPageForm((prev) => ({ ...prev, role: 'admin', error: '', generatedLink: '' }))}><span>♙</span> Admin</button>
                        <button type="button" className={userPageForm.role === 'editor' ? 'active' : ''} disabled={userPageForm.submitting} onClick={() => setUserPageForm((prev) => ({ ...prev, role: 'editor', error: '', generatedLink: '' }))}><span>▶</span> Editor</button>
                    </div>
                    {userPageForm.generatedLink ? (
                        <div className="invite-link-result">
                            <div className="login-notice" role="status">
                                ✓ Welcome invite link generated for <strong>{userPageForm.email}</strong> ({userPageForm.role === 'admin' ? 'Admin' : userPageForm.roleType}){userPageForm.emailSent ? ' and sent with a welcome email!' : '.'}
                            </div>
                            {userPageForm.emailError && <div className="alert">Email warning: {userPageForm.emailError} — copy and share the invite link manually below.</div>}
                            <label className="payout-field">Shareable invite link (valid 7 days)
                                <div className="invite-copy-row">
                                    <input readOnly value={userPageForm.generatedLink} onFocus={(e) => e.target.select()} />
                                    <button type="button" className="primary compact" onClick={copyPageInvite}>{userPageForm.copied ? 'Copied!' : 'Copy link'}</button>
                                </div>
                                <small>Share this link with the user. They can open it, enter their name, and log in straight away.</small>
                            </label>
                            <div className="settings-actions">
                                <button type="button" className="secondary" disabled={userPageForm.submitting} onClick={submitUserPageForm}>{userPageForm.submitting ? 'Sending…' : 'Resend invite email'}</button>
                                <button type="button" className="primary" onClick={() => setUserPageForm((prev) => ({ ...prev, name: '', email: '', generatedLink: '', emailError: '', copied: false, error: '' }))}>Invite another user</button>
                            </div>
                        </div>
                    ) : (
                        <form onSubmit={submitUserPageForm}>
                            {userPageForm.error && <div className="alert create-user-alert">{userPageForm.error}</div>}
                            <label>{userPageForm.mode === 'invite' ? 'Full name (optional — for welcome email)' : 'Full name'}
                                <input required={userPageForm.mode === 'direct'} placeholder={userPageForm.role === 'admin' ? 'e.g. Karthik' : 'e.g. Arun Kumar'} value={userPageForm.name} onChange={(e) => setUserPageForm((prev) => ({ ...prev, name: e.target.value }))} />
                            </label>
                            <label>Email address
                                <input type="email" required placeholder="newuser@example.com" value={userPageForm.email} onChange={(e) => setUserPageForm((prev) => ({ ...prev, email: e.target.value }))} />
                            </label>
                            {userPageForm.mode === 'direct' && (
                                <label>Phone / WhatsApp (optional)
                                    <input type="tel" placeholder="919876543210" value={userPageForm.phone} onChange={(e) => setUserPageForm((prev) => ({ ...prev, phone: e.target.value }))} />
                                </label>
                            )}
                            {userPageForm.role === 'editor' && (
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
                                                aria-checked={userPageForm.roleType === val}
                                                className={`role-type-card ${userPageForm.roleType === val ? 'active' : ''}`}
                                                onClick={() => setUserPageForm((prev) => ({ ...prev, roleType: val }))}
                                            >
                                                <span className="role-type-icon">{icon}</span>
                                                <div>
                                                    <strong>{val}</strong>
                                                    <small>{desc}</small>
                                                </div>
                                                <i className="role-type-check">{userPageForm.roleType === val ? '✓' : ''}</i>
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            )}
                            {userPageForm.mode === 'direct' && (
                                <label>Password (optional)
                                    <input type="password" minLength={8} placeholder="Leave blank for Email OTP login" value={userPageForm.password} onChange={(e) => setUserPageForm((prev) => ({ ...prev, password: e.target.value }))} />
                                    <small className="field-help">User can sign in immediately using Email OTP sent to their email.</small>
                                </label>
                            )}
                            <div className="settings-actions">
                                <button type="submit" className="primary" disabled={userPageForm.submitting}>
                                    {userPageForm.submitting ? 'Please wait…' : userPageForm.mode === 'invite' ? 'Generate invite link →' : userPageForm.role === 'admin' ? 'Create admin →' : 'Create editor →'}
                                </button>
                            </div>
                        </form>
                    )}
                </section>
                <aside className="notification-card">
                    <p className="eyebrow">TEAM SUMMARY</p>
                    <h2>Workspace access</h2>
                    <div className="channel-row"><span>♙</span><div><strong>Admins</strong><small>{admins.length} account(s)</small></div></div>
                    <div className="channel-row"><span>▶</span><div><strong>Editors</strong><small>{editors.length} account(s)</small></div></div>
                    <div className="channel-row"><span>✉</span><div><strong>Pending invites</strong><small>{invites.length} active link(s)</small></div></div>
                    <div className="create-user-side-actions">
                        <button type="button" className="secondary compact" onClick={() => onNavigate('editors')}>Manage editors</button>
                        <button type="button" className="secondary compact" onClick={() => onNavigate('settings')}>Admin details</button>
                    </div>
                </aside>
            </div>
            <section className="admin-accounts-panel">
                <div className="admin-accounts-head">
                    <div>
                        <p className="eyebrow">PENDING INVITATIONS</p>
                        <h2>Active invite links ({invites.length})</h2>
                    </div>
                </div>
                {invites.length === 0 ? (
                    <div className="empty">No pending invite links yet. Enter an email above to generate an invite link.</div>
                ) : (
                    <div className="editor-grid">
                        {invites.map((inv) => (
                            <article className="editor-profile-card" key={inv._id}>
                                <div className="editor-card-head">
                                    <div className="editor-card-identity">
                                        <div className="avatar editor-card-avatar">{inv.email?.charAt(0)?.toUpperCase() || 'U'}</div>
                                        <div className="editor-card-meta">
                                            <h3>{inv.email}</h3>
                                            <p>{inv.role === 'admin' ? 'Admin invite' : `${inv.roleType || 'Editor'} invite`} · Expires {new Date(inv.expiresAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</p>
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
        {page === 'payments' && <><Header title="Payments" subtitle="Upload payout screenshots and track balances." /><div className="table-card"><table><thead><tr><th>Editor</th><th>Wallet balance</th><th>Payout history</th><th>Action</th></tr></thead><tbody>{payments.map((item) => <tr key={item.editor._id}><td><strong>{item.editor.name}</strong><small>{item.editor.email}</small></td><td>{money(item.balance)}</td><td><div className="payout-history">{item.payouts?.length ? item.payouts.map((payout) => <div className="payout-entry" key={payout._id}><div><strong>{money(payout.amount)}</strong><small>{new Date(payout.createdAt).toLocaleDateString()} · {payout.status}{payout.upiTransactionId ? ` · UPI ${payout.upiTransactionId}` : ''}</small></div>{payout.screenshotUrl ? <div className="payout-entry-actions"><button type="button" className="secondary compact" onClick={() => setScreenshotPreview({ url: payout.screenshotUrl, editorName: item.editor.name, amount: payout.amount })}>View screenshot</button><button type="button" className="secondary compact payout-delete" onClick={() => setPayoutToDelete(payout)}>Delete screenshot</button></div> : <small className="payout-removed">Screenshot deleted</small>}</div>) : <small className="payout-empty">No payout screenshots yet.</small>}</div></td><td><button className="secondary" onClick={() => openPayoutForm(item.editor._id)}>Upload payout screenshot</button></td></tr>)}</tbody></table></div></>}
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
                                            <p>{inv.role === 'admin' ? 'Admin invite' : `${inv.roleType || 'Editor'} invite`} · Expires {new Date(inv.expiresAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</p>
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
                        <h2>Admin accounts ({admins.length})</h2>
                    </div>
                    <button type="button" className="secondary compact" onClick={() => openCreateUserModal('admin')}>+ Add admin</button>
                </div>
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
                        <input type="datetime-local" value={reworkDeadline} onChange={(e) => setReworkDeadline(e.target.value)} />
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
                            <p className="eyebrow">{createUserModal.role === 'admin' ? 'WORKSPACE ADMIN' : 'FREELANCE TEAM'}</p>
                            <h2 id="create-user-title">{createUserModal.mode === 'invite' ? 'Generate invite link' : createUserModal.role === 'admin' ? 'Create admin' : 'Create editor'}</h2>
                        </div>
                        <button type="button" className="payout-close" aria-label="Close create account dialog" disabled={createUserModal.submitting} onClick={closeCreateUserModal}>×</button>
                    </div>
                    <div className="invite-mode-tabs" role="tablist" aria-label="Onboarding method">
                        <button type="button" className={createUserModal.mode === 'invite' ? 'active' : ''} disabled={createUserModal.submitting} onClick={() => setCreateUserModal((prev) => prev ? { ...prev, mode: 'invite', error: '', generatedLink: '' } : prev)}>Invite link</button>
                        <button type="button" className={createUserModal.mode === 'direct' ? 'active' : ''} disabled={createUserModal.submitting} onClick={() => setCreateUserModal((prev) => prev ? { ...prev, mode: 'direct', error: '', generatedLink: '' } : prev)}>Create directly</button>
                    </div>
                    <div className="role-selector create-user-role-tabs" aria-label="Account role">
                        <button type="button" className={createUserModal.role === 'admin' ? 'active' : ''} disabled={createUserModal.submitting} onClick={() => setCreateUserModal((prev) => prev ? { ...prev, role: 'admin', error: '', generatedLink: '' } : prev)}><span>♙</span> Admin</button>
                        <button type="button" className={createUserModal.role === 'editor' ? 'active' : ''} disabled={createUserModal.submitting} onClick={() => setCreateUserModal((prev) => prev ? { ...prev, role: 'editor', error: '', generatedLink: '' } : prev)}><span>▶</span> Editor</button>
                    </div>
                    {createUserModal.generatedLink ? (
                        <div className="invite-link-result">
                            <div className="login-notice" role="status">
                                ✓ Welcome invite link generated for <strong>{createUserModal.email}</strong> ({createUserModal.role === 'admin' ? 'Admin' : createUserModal.roleType}){createUserModal.emailSent ? ' and sent with a welcome email!' : '.'}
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
                                    {createUserModal.submitting ? 'Generating…' : createUserModal.mode === 'invite' ? 'Generate invite link →' : createUserModal.role === 'admin' ? 'Create admin →' : 'Create editor →'}
                                </button>
                            </div>
                        </form>
                    )}
                </section>
            </div>
        )}
    </>;
}

export default function App() {
    const [user, setUser] = useState(() => { try { return JSON.parse(localStorage.getItem('frameflow_user')); } catch { return null; } });
    const [page, setPage] = useState(() => window.location.hash.replace('#/', '') || 'dashboard');
    const [inviteToken, setInviteToken] = useState(() => getInviteTokenFromHash());
    const [busy, setBusy] = useState(false);
    const [dark, setDark] = useState(() => { try { return localStorage.getItem('frameflow_theme') === 'dark'; } catch { return false; } });
    useEffect(() => {
        const onHashChange = () => setInviteToken(getInviteTokenFromHash());
        window.addEventListener('hashchange', onHashChange);
        return () => window.removeEventListener('hashchange', onHashChange);
    }, []);
    useEffect(() => {
        document.body.classList.toggle('dark', dark);
        try { localStorage.setItem('frameflow_theme', dark ? 'dark' : 'light'); } catch { /* ignore storage errors */ }
    }, [dark]);
    useEffect(() => {
        if (inviteToken) return;
        if (user?.role === 'editor' && !['marketplace', 'projects', 'wallet', 'settings'].includes(page)) {
            setPage('marketplace');
            window.location.hash = '/marketplace';
        } else if (user?.role === 'admin' && !['dashboard', 'projects', 'review', 'editors', 'create-user', 'payments', 'settings'].includes(page)) {
            setPage('dashboard');
            window.location.hash = '/dashboard';
        }
    }, [user, page, inviteToken]);
    const navigate = (next) => { setPage(next); window.location.hash = `/${next}` };
    const logout = () => { localStorage.removeItem('frameflow_token'); localStorage.removeItem('frameflow_user'); setUser(null) };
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
                const startPage = next.role === 'editor' ? 'marketplace' : 'dashboard';
                setInviteToken('');
                setUser(next);
                setPage(startPage);
                window.location.hash = `/${startPage}`;
            }}
            onBackToLogin={() => {
                const fallbackPage = user?.role === 'editor' ? 'marketplace' : 'dashboard';
                setInviteToken('');
                setPage(fallbackPage);
                window.location.hash = user ? `/${fallbackPage}` : '';
            }}
        />;
    }
    if (!user) return <Login onLogin={(next) => { const startPage = next.role === 'editor' ? 'marketplace' : 'dashboard'; setUser(next); setPage(startPage); window.location.hash = `/${startPage}`; }} />;
    return <Shell user={user} onLogout={logout} page={page} onNavigate={navigate} dark={dark} onToggleTheme={() => setDark((prev) => !prev)}>{busy && <div className="busy">Working…</div>}{user.role === 'admin' ? <AdminView onBusy={setBusy} page={page} user={user} onUserUpdate={setUser} onNavigate={navigate} /> : user.role === 'editor' ? <EditorView onBusy={setBusy} page={page} user={user} onUserUpdate={setUser} onNavigate={navigate} /> : <div><Header title="Client workspace" subtitle="View and approve assigned projects." /><div className="empty">Client project tools are ready for your posted projects.</div></div>}</Shell>;
}
