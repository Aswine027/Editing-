import { useEffect, useState } from 'react';

const api = async (path, options = {}) => {
    const token = localStorage.getItem('frameflow_token');
    const headers = { ...(options.headers || {}) };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (!(options.body instanceof FormData)) headers['Content-Type'] = 'application/json';

    let response;
    try {
        response = await fetch(path, { ...options, headers });
    } catch (proxyError) {
        try {
            response = await fetch(`http://localhost:5000${path}`, { ...options, headers });
        } catch (directError) {
            throw new Error('Backend server is unavailable. Start it with npm run dev --prefix server.');
        }
    }

    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.message || 'Request failed');
    return data;
};

const money = (value) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(value || 0);
const statusClass = (status) => status?.toLowerCase().replaceAll(' ', '-');
const getTimeGreeting = () => {
    const hour = new Date().getHours();
    if (hour >= 5 && hour < 12) return 'Good Morning';
    if (hour >= 12 && hour < 17) return 'Good Afternoon';
    return 'Good Evening';
};

function Login({ onLogin }) {
    const [role, setRole] = useState('admin');
    const [flow, setFlow] = useState('login');
    const [form, setForm] = useState({ name: '', email: '', password: '', phone: '', signupCode: '', otp: '' });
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
            if (flow === 'verify') {
                const data = await api('/api/auth/editor/otp/verify', { method: 'POST', body: JSON.stringify({ email: form.email, otp: form.otp, purpose: 'signup' }) });
                localStorage.setItem('frameflow_token', data.token);
                localStorage.setItem('frameflow_user', JSON.stringify(data.user));
                onLogin(data.user);
                return;
            }
            if (flow === 'signup') {
                if (role === 'editor') {
                    const data = await api('/api/auth/editor/signup', { method: 'POST', body: JSON.stringify(form) });
                    setFlow('verify');
                    setNotice(data.message);
                    return;
                }
                await api('/api/auth/admin/signup', { method: 'POST', body: JSON.stringify(form) });
            }
            const data = await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ email: form.email, password: form.password, role }) });
            localStorage.setItem('frameflow_token', data.token);
            localStorage.setItem('frameflow_user', JSON.stringify(data.user));
            onLogin(data.user);
        } catch (err) { setError(err.message); }
        finally { setBusy(false); }
    };

    const resendSignupCode = async () => {
        setError('');
        setNotice('');
        try {
            const data = await api('/api/auth/editor/otp/request', { method: 'POST', body: JSON.stringify({ email: form.email, purpose: 'signup' }) });
            setNotice(data.message);
        } catch (err) { setError(err.message); }
    };

    return <div className="login-shell">
        <section className="login-visual"><div className="brand-mark">F</div><div><p className="eyebrow">PRIVATE CREATOR NETWORK</p><h1>Great edits deserve<br />a great workflow.</h1><p>Claim, create, review and get paid — all in one focused workspace.</p></div></section>
        <section className="login-panel">
            <form className="login-card" onSubmit={submit}>
                <div className="mobile-brand"><span className="brand-mark small">F</span><strong>FrameFlow</strong></div>
                <p className="eyebrow">{flow === 'login' ? 'WELCOME BACK' : flow === 'verify' ? 'EMAIL VERIFICATION' : 'JOIN FRAMEFLOW'}</p>
                <h2>{flow === 'login' ? 'Sign in to your workspace' : flow === 'verify' ? 'Verify your email' : 'Create your account'}</h2>
                {flow !== 'verify' && <div className="role-selector" aria-label="Account type">
                    <button type="button" className={role === 'admin' ? 'active' : ''} onClick={() => selectRole('admin')}><span>♙</span> Admin</button>
                    <button type="button" className={role === 'editor' ? 'active' : ''} onClick={() => selectRole('editor')}><span>▶</span> Editor</button>
                </div>}
                {error && <div className="alert">{error}</div>}
                {notice && <div className="login-notice" role="status">{notice}</div>}
                {flow === 'signup' && <>
                    <label>Full name<input autoComplete="name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required /></label>
                    <label>Phone number (optional)<input type="tel" autoComplete="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></label>
                </>}
                {flow !== 'verify' && <>
                    <label>Email address<input type="email" autoComplete="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required /></label>
                    <label>Password<input type="password" autoComplete={flow === 'signup' ? 'new-password' : 'current-password'} minLength={flow === 'signup' ? 8 : undefined} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required /></label>
                    {flow === 'signup' && role === 'admin' && <label>Admin invitation code<input type="password" autoComplete="off" value={form.signupCode} onChange={(e) => setForm({ ...form, signupCode: e.target.value })} required /><span className="field-hint">Get this code from your workspace owner.</span></label>}
                </>}
                {flow === 'verify' && <label>6-digit code<input inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={form.otp} onChange={(e) => setForm({ ...form, otp: e.target.value.replace(/\D/g, '').slice(0, 6) })} required /></label>}
                <button className="primary full" type="submit" disabled={busy}>{busy ? 'Please wait…' : flow === 'verify' ? 'Verify email' : flow === 'signup' ? `Create ${role} account` : 'Sign in'} <span>→</span></button>
                {flow === 'verify' && <button className="login-text-button" type="button" onClick={resendSignupCode}>Resend verification code</button>}
                {flow !== 'verify' ? <p className="login-hint">{flow === 'login' ? 'New to FrameFlow?' : 'Already registered?'} <button className="login-text-button" type="button" onClick={() => { setFlow(flow === 'login' ? 'signup' : 'login'); setError(''); setNotice(''); }}>{flow === 'login' ? 'Create account' : 'Sign in'}</button></p> : <p className="login-hint">Code sent to {form.email}. <button className="login-text-button" type="button" onClick={() => { setFlow('signup'); setError(''); setNotice(''); }}>Back</button></p>}
            </form>
        </section>
    </div>;
}

function Shell({ user, onLogout, page, onNavigate, children }) {
    const [dark, setDark] = useState(false);
    useEffect(() => { document.body.className = dark ? 'dark' : ''; }, [dark]);
    const items = user.role === 'admin'
        ? [['dashboard', '◫', 'Dashboard'], ['projects', '▣', 'Projects'], ['review', '✓', 'Review queue'], ['editors', '♙', 'Editors'], ['payments', '₹', 'Payments'], ['settings', '⚙', 'Admin details']]
        : user.role === 'editor'
            ? [['marketplace', '◫', 'Marketplace'], ['projects', '▣', 'My projects'], ['wallet', '◉', 'Wallet']]
            : [['dashboard', '◫', 'Dashboard'], ['projects', '▣', 'Projects'], ['review', '✓', 'Approvals']];
    return <div className="app-shell">
        <aside className="sidebar"><div className="brand"><span className="brand-mark small">F</span><strong>FrameFlow</strong></div>
            <nav>{items.map(([key, icon, label]) => <button key={key} className={page === key ? 'active' : ''} onClick={() => onNavigate(key)}><span>{icon}</span>{label}</button>)}</nav>
            <div className="sidebar-bottom"><button className="theme-button" onClick={() => setDark(!dark)}>{dark ? '☀' : '◐'} <span>{dark ? 'Light mode' : 'Dark mode'}</span></button><div className="profile"><div className="avatar">{user.name?.charAt(0)}</div><div><strong>{user.name}</strong><small>{user.role}</small></div><button onClick={onLogout}>↪</button></div></div>
        </aside><main className="main">{children}</main>
    </div>;
}

function Header({ title, subtitle, action }) {
    return <header className="topbar"><div><p className="eyebrow">FRAMEFLOW WORKSPACE</p><h1>{title}</h1>{subtitle && <p>{subtitle}</p>}</div>{action}</header>;
}

function ProjectCard({ project, onClaim, onSubmit, submitting }) {
    const [link, setLink] = useState('');
    return <article className={`project-card ${project.status === 'Open' ? 'project-available' : ''}`}>
        <div className="card-head"><span className={`status ${statusClass(project.status)}`}>{project.status}</span><strong>{money(project.amount)}</strong></div>
        <p className="client-name">{project.clientName}</p><h3>{project.name}</h3><p className="description">{project.description}</p>
        <div className="project-meta"><span>◷ Due {new Date(project.deadline).getDate()} {new Intl.DateTimeFormat('en-IN', { month: 'short' }).format(new Date(project.deadline))}</span><span>▶ Reference</span></div>
        {project.status === 'Open' && onClaim && <button className="primary full" onClick={() => onClaim(project)}>Claim project <span>→</span></button>}
        {(project.status === 'In Progress' || project.status === 'Revision Requested' || project.status === 'Submitted') && onSubmit && <div className="submit-row"><input placeholder="Drive or YouTube link" value={link} onChange={(e) => setLink(e.target.value)} /><button className="primary" disabled={submitting} onClick={() => onSubmit(project, link)}>Submit</button></div>}
    </article>;
}

function EditorView({ onBusy, page, user, onNavigate }) {
    const [projects, setProjects] = useState([]);
    const [wallet, setWallet] = useState(null);
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState('');
    const [filter, setFilter] = useState('All');
    const liveTime = new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const dashboard = { statuses: {} };
    const submissions = [];
    const editors = [];
    const payments = [];

    const load = async () => {
        try { setProjects(await api('/api/projects')); setWallet(await api('/api/wallet')); }
        catch (err) { setError(err.message); }
    };
    useEffect(() => {
        load();
        const refreshTimer = window.setInterval(load, 5000);
        return () => window.clearInterval(refreshTimer);
    }, []);

    const claim = async (project) => {
        onBusy(true);
        try { await api(`/api/projects/${project._id}/claim`, { method: 'POST', body: '{}' }); await load(); }
        catch (err) { setError(err.message); }
        finally { onBusy(false); }
    };
    const submit = async (project, link) => {
        setSubmitting(true);
        try { await api(`/api/projects/${project._id}/submissions`, { method: 'POST', body: JSON.stringify({ link }) }); await load(); }
        catch (err) { setError(err.message); }
        finally { setSubmitting(false); }
    };
    const receive = async (payout) => {
        try { await api(`/api/payouts/${payout._id}/received`, { method: 'POST', body: '{}' }); await load(); }
        catch (err) { setError(err.message); }
    };

    const openProjects = projects.filter((project) => project.status === 'Open');
    const mine = projects.filter((project) => project.status !== 'Open');
    const filtered = filter === 'All' ? mine : filter === 'Submitted' ? mine.filter((project) => ['Submitted', 'Revision Requested'].includes(project.status)) : mine.filter((project) => project.status === filter);

    return <>
        {error && <div className="alert page-alert">{error}</div>}
        {page === 'marketplace' && <>
            <Header title="Project marketplace" subtitle="Choose from the latest available editing projects." />
            {openProjects.length > 0 && <div className="marketplace-alert" role="alert"><span className="alert-bell">🔔</span><div><strong>{openProjects.length} new project{openProjects.length === 1 ? '' : 's'} available</strong><p>Claim a project now before another editor takes it.</p></div><b>{openProjects.length}</b></div>}
            <div className="market-summary"><div><small>Available projects</small><strong>{openProjects.length}</strong></div><div><small>My active work</small><strong>{mine.filter((project) => project.status !== 'Completed').length}</strong></div><div><small>Completed</small><strong>{mine.filter((project) => project.status === 'Completed').length}</strong></div></div>
            <div className="section-head"><div><p className="eyebrow">AVAILABLE NOW</p><h2>Open projects <span>{openProjects.length}</span></h2></div></div>
            <div className="project-grid">{openProjects.map((project) => <ProjectCard key={project._id} project={project} onClaim={claim} />)}{openProjects.length === 0 && <div className="empty">No open projects right now.</div>}</div>
        </>}
        {page === 'projects' && <>
            <Header title="My projects" subtitle="Track submissions, revisions and completed work." />
            <div className="project-summary-bar">
                <div><small>Total projects</small><strong>{mine.length}</strong></div>
                <div><small>In progress</small><strong>{mine.filter((project) => project.status === 'In Progress').length}</strong></div>
                <div><small>Submitted</small><strong>{mine.filter((project) => ['Submitted', 'Revision Requested'].includes(project.status)).length}</strong></div>
                <div><small>Completed</small><strong>{mine.filter((project) => project.status === 'Completed').length}</strong></div>
            </div>
            <div className="status-filter" role="tablist">
                {[['All', mine.length], ['In Progress', mine.filter((p) => p.status === 'In Progress').length], ['Submitted', mine.filter((p) => ['Submitted', 'Revision Requested'].includes(p.status)).length], ['Completed', mine.filter((p) => p.status === 'Completed').length]].map(([label, count]) => <button key={label} type="button" className={filter === label ? 'active' : ''} aria-selected={filter === label} onClick={() => setFilter(label)}><span>{label}</span><b>{count}</b></button>)}
            </div>
            <div className="project-grid">{filtered.map((project) => <ProjectCard key={project._id} project={project} onSubmit={submit} submitting={submitting} />)}{filtered.length === 0 && <div className="empty"><strong>No projects here</strong><p>Your claimed projects will appear here.</p></div>}</div>
        </>}
        {page === 'wallet' && <>
            <Header title="Wallet & payments" subtitle="Track approved earnings and confirm payouts." />
        </>}
    </>;
}

function AdminView({ onBusy, page, user, onUserUpdate, onNavigate }) {
    const [projects, setProjects] = useState([]); const [submissions, setSubmissions] = useState([]); const [editors, setEditors] = useState([]); const [payments, setPayments] = useState([]); const [dashboard, setDashboard] = useState(null); const [showForm, setShowForm] = useState(false); const [error, setError] = useState('');
    const [payoutForm, setPayoutForm] = useState(null);
    const [payoutSubmitting, setPayoutSubmitting] = useState(false);
    const [screenshotPreview, setScreenshotPreview] = useState(null);
    const [payoutToDelete, setPayoutToDelete] = useState(null);
    const [payoutDeleting, setPayoutDeleting] = useState(false);
    const [selectedEditor, setSelectedEditor] = useState(null);
    const [managingEditorId, setManagingEditorId] = useState(null);
    const [form, setForm] = useState({ name: '', clientName: '', footageLink: '', referenceLink: '', amount: '', description: '', deadline: '' });
    const [editingProjectId, setEditingProjectId] = useState(null);
    const [profile, setProfile] = useState({ name: user?.name || '', email: user?.email || '', phone: user?.phone || '' });
    const [profileStatus, setProfileStatus] = useState('');
    const [liveTime, setLiveTime] = useState(() => new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }));
    useEffect(() => {
        const clock = window.setInterval(() => setLiveTime(new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })), 1000);
        return () => window.clearInterval(clock);
    }, []);
    const load = async () => {
        try {
            setProjects(await api('/api/projects'));
            setSubmissions(await api('/api/submissions'));
            setEditors(await api('/api/admin/editors'));
            setPayments(await api('/api/admin/payments'));
            setDashboard(await api('/api/admin/dashboard'));
            const me = await api('/api/me');
            setProfile({ name: me.name || '', email: me.email || '', phone: me.phone || '' });
        }
        catch (e) { setError(e.message); }
    };
    useEffect(() => {
        load();
        const adminRefreshTimer = window.setInterval(load, 5000);
        return () => window.clearInterval(adminRefreshTimer);
    }, []);
    const createProject = async (event) => { event.preventDefault(); onBusy(true); try { await api('/api/projects', { method: 'POST', body: JSON.stringify({ ...form, amount: Number(form.amount) }) }); setShowForm(false); await load(); } catch (e) { setError(e.message); } finally { onBusy(false); } };
    const review = async (submission, action) => { const comment = action === 'revision' ? window.prompt('Revision instructions') : ''; if (action === 'revision' && !comment) return; try { await api(`/api/submissions/${submission._id}/review`, { method: 'PATCH', body: JSON.stringify({ action, comment }) }); await load(); } catch (e) { setError(e.message); } };
    const approveClient = async (submission) => { try { await api(`/api/projects/${submission.project._id}/client-approve`, { method: 'POST', body: '{}' }); await load(); } catch (e) { setError(e.message); } };
    const createEditor = async () => { const name = window.prompt('Editor name'); if (!name) return; const email = window.prompt('Editor email'); if (!email) return; const roleType = window.prompt('Role type: Editor or Designer', 'Editor'); if (!roleType) return; const password = window.prompt('Temporary password', 'Password123!'); if (!password) return; try { await api('/api/admin/editors', { method: 'POST', body: JSON.stringify({ name, email, roleType: roleType.toLowerCase() === 'designer' ? 'Designer' : 'Editor', password }) }); await load(); } catch (e) { setError(e.message); } };
    const openPayoutForm = (editorId) => setPayoutForm({ editorId, amount: '', screenshot: null });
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
        if (!payoutForm?.screenshot) return;
        const body = new FormData();
        body.append('editorId', payoutForm.editorId);
        body.append('amount', payoutForm.amount);
        body.append('screenshot', payoutForm.screenshot);
        setPayoutSubmitting(true);
        try { await api('/api/admin/payouts', { method: 'POST', body }); setPayoutForm(null); await load(); }
        catch (e) { setError(e.message); }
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
    const saveProfile = async (event) => { event.preventDefault(); setProfileStatus('Saving…'); try { const updated = await api('/api/me', { method: 'PATCH', body: JSON.stringify(profile) }); const nextUser = { id: updated._id, name: updated.name, email: updated.email, role: updated.role }; localStorage.setItem('frameflow_user', JSON.stringify(nextUser)); onUserUpdate(nextUser); setProfileStatus('Admin details saved successfully.'); } catch (e) { setProfileStatus(e.message); } };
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
            deadline: project.deadline ? new Date(project.deadline).toISOString().slice(0, 10) : ''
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
        {page === 'dashboard' && <><Header title={`${getTimeGreeting()}, ${user?.name || 'Admin'}`} subtitle="A complete overview of projects, reviews and team activity." action={<div className="dashboard-actions"><span className="live-clock">◷ {liveTime}</span><button type="button" className="primary" onClick={() => openProjectForm()}>+ New project</button></div>} />
            {dashboard && <div className="stats">{Object.entries(dashboard.statuses).map(([name, count]) => <div className="stat" key={name}><small>{name}</small><strong>{count}</strong><span>projects</span></div>)}</div>}
            <div className="dashboard-live-grid">
                <section className="live-panel"><div className="live-panel-head"><div><p className="eyebrow">LIVE WORKSPACE</p><h2>Project activity</h2></div><span className="live-indicator"><i></i> Live</span></div><div className="live-timeline">
                    <div className="timeline-item"><span className="timeline-icon">◆</span><div><strong>Open projects</strong><p>{projects.filter((project) => project.status === 'Open').length} project(s) ready for editors</p></div><small>{projects.filter((project) => project.status === 'Open').length}</small></div>
                    <div className="timeline-item"><span className="timeline-icon">✓</span><div><strong>Submission queue</strong><p>{submissions.length} submission(s) available for review</p></div><small>{submissions.length}</small></div>
                </div></section>
            </div>
        </>}
        {page === 'projects' && <><Header title="Projects" subtitle="Create, edit and track every assignment." action={<button className="primary" onClick={() => { setEditingProjectId(null); setForm({ name: '', clientName: '', footageLink: '', referenceLink: '', amount: '', description: '', deadline: '' }); setShowForm(true); }}>+ New project</button>} />{showForm && <form className="project-form" onSubmit={saveProject}><div className="form-title"><h2>{editingProjectId ? 'Edit project' : 'Create project'}</h2><button type="button" onClick={() => { setShowForm(false); setEditingProjectId(null); }}>×</button></div><div className="form-grid">
            {[['name', 'Project name'], ['clientName', 'Client name'], ['footageLink', 'Footage link'], ['referenceLink', 'Reference link'], ['amount', 'Quoted amount']].map(([key, label]) => <label key={key}>{label}<input required type={key === 'amount' ? 'number' : 'text'} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} /></label>)}
            <label>Deadline<input required type="date" value={form.deadline} onChange={(e) => setForm({ ...form, deadline: e.target.value })} /></label>
            <label className="wide">Description<textarea required value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></label>
        </div><button className="primary">Publish project</button></form>}<div className="table-card"><table><thead><tr><th>Project</th><th>Client</th><th>Amount</th><th>Status</th><th>Deadline</th><th>Actions</th></tr></thead><tbody>{projects.map((project) => <tr key={project._id}><td><strong>{project.name}</strong><small>{project.assignedEditor?.name || 'Not assigned'}</small></td><td>{project.clientName}</td><td>{money(project.amount)}</td><td><span className={`status ${statusClass(project.status)}`}>{project.status}</span></td><td>{new Date(project.deadline).toLocaleDateString()}</td>
            <td><button className="secondary" onClick={() => editProject(project)}>✎ Edit</button><button className="secondary" onClick={() => deleteProject(project)}>🗑️ Delete</button></td></tr>)}</tbody></table></div></>}
        {page === 'review' && <><Header title="Review queue" subtitle="Approve edits or request revisions." /><div className="project-grid">{submissions.map((submission) => <article className="review-card" key={submission._id}><div className="card-head"><span className={`status ${statusClass(submission.status)}`}>{submission.status}</span><small>{submission.editor?.name}</small></div><h3>{submission.project?.name}</h3><a className="video-link" href={submission.link} target="_blank">Open final video ↗</a><div className="button-row"><button className="secondary" onClick={() => review(submission, 'revision')}>Request revision</button><button className="primary" onClick={() => review(submission, 'approve')}>Approve</button>{submission.status === 'Approved' && <button className="primary" onClick={() => approveClient(submission)}>Mark client approved</button>}</div></article>)}</div></>}
        {page === 'editors' && <><Header title="Editor management" subtitle="Manage your freelance team." /><div className="editor-grid">{sortedEditors.map((editor) => {
            const activeProjects = projects.filter((project) => project.assignedEditor && String(project.assignedEditor._id || project.assignedEditor) === String(editor._id) && project.status !== 'Completed');
            return <article className={`editor-profile-card ${activeProjects.length > 0 ? 'working-now' : ''} ${editor.active ? 'is-active' : 'is-inactive'}`} key={editor._id}>
                <div className="editor-card-top"></div>
                <div className="editor-card-body"><p className="eyebrow">{(editor.roleType || 'EDITOR / DESIGNER').toUpperCase()}</p><h3>{editor.name}</h3>
                    <div className="editor-project-info"><span>Current project</span><strong>{activeProjects[0]?.name || 'No active project'}</strong></div>
                </div>
                <div className="editor-card-actions"><button type="button" className="secondary compact" aria-label={`View ${editor.name}'s profile`} onClick={() => setSelectedEditor(editor)}>View profile</button><button type="button" className="secondary compact" aria-label={`${editor.active ? 'Deactivate' : 'Activate'} ${editor.name}`} disabled={managingEditorId === editor._id} onClick={() => manageEditor(editor)}>{managingEditorId === editor._id ? 'Saving…' : 'Manage'}</button></div>
            </article>;
        })}</div></>}
        {page === 'payments' && <><Header title="Payments" subtitle="Upload payout screenshots and track balances." /><div className="table-card"><table><thead><tr><th>Editor</th><th>Wallet balance</th><th>Payout history</th><th>Action</th></tr></thead><tbody>{payments.map((item) => <tr key={item.editor._id}><td><strong>{item.editor.name}</strong><small>{item.editor.email}</small></td><td>{money(item.balance)}</td><td><div className="payout-history">{item.payouts?.length ? item.payouts.map((payout) => <div className="payout-entry" key={payout._id}><div><strong>{money(payout.amount)}</strong><small>{new Date(payout.createdAt).toLocaleDateString()} · {payout.status}</small></div>{payout.screenshotUrl ? <div className="payout-entry-actions"><button type="button" className="secondary compact" onClick={() => setScreenshotPreview({ url: payout.screenshotUrl, editorName: item.editor.name, amount: payout.amount })}>View screenshot</button><button type="button" className="secondary compact payout-delete" onClick={() => setPayoutToDelete(payout)}>Delete screenshot</button></div> : <small className="payout-removed">Screenshot deleted</small>}</div>) : <small className="payout-empty">No payout screenshots yet.</small>}</div></td><td><button className="secondary" onClick={() => openPayoutForm(item.editor._id)}>Upload payout screenshot</button></td></tr>)}</tbody></table></div></>}
        {page === 'settings' && <><Header title="Admin details" subtitle="Manage email and WhatsApp notification details." /><div className="settings-grid"><form className="settings-card" onSubmit={saveProfile}><div className="settings-heading"><div className="avatar large">{profile.name?.charAt(0) || 'A'}</div><div><p className="eyebrow">ACCOUNT INFORMATION</p><h2>Notification contact</h2></div></div><label>Admin name<input required value={profile.name} onChange={(e) => setProfile({ ...profile, name: e.target.value })} /></label><label>Admin email<input required type="email" value={profile.email} onChange={(e) => setProfile({ ...profile, email: e.target.value })} /></label><label>WhatsApp number<input required type="tel" value={profile.phone} onChange={(e) => setProfile({ ...profile, phone: e.target.value })} placeholder="919876543210" /></label>{profileStatus && <div className="settings-status">{profileStatus}</div>}<div className="settings-actions"><button className="primary" type="submit">Save admin details</button><button className="secondary" type="button" onClick={testNotifications}>Send test message</button></div></form><aside className="notification-card"><p className="eyebrow">NOTIFICATION STATUS</p><h2>Delivery channels</h2><div className="channel-row"><span>✉</span><div><strong>Email</strong><small>{profile.email}</small></div></div><div className="channel-row"><span>◉</span><div><strong>WhatsApp</strong><small>{profile.phone}</small></div></div></aside></div></>}
        {payoutForm && <div className="payout-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget && !payoutSubmitting) setPayoutForm(null); }}>
            <section className="payout-dialog" role="dialog" aria-modal="true" aria-labelledby="payout-title">
                <div className="payout-dialog-heading"><div><p className="eyebrow">PAYMENT RECORD</p><h2 id="payout-title">Record payout</h2></div><button type="button" className="payout-close" aria-label="Close payout form" disabled={payoutSubmitting} onClick={() => setPayoutForm(null)}>×</button></div>
                <form onSubmit={savePayout}>
                    <label className="payout-field">Amount paid<div className="payout-amount-field"><span>₹</span><input type="number" min="1" step="0.01" required autoFocus value={payoutForm.amount} onChange={(event) => setPayoutForm({ ...payoutForm, amount: event.target.value })} placeholder="0.00" /></div></label>
                    <label className="payout-field">Payment screenshot<input type="file" accept="image/*" required onChange={(event) => setPayoutForm({ ...payoutForm, screenshot: event.target.files?.[0] || null })} /><small>Choose an image of the payment confirmation.</small></label>
                    <div className="payout-dialog-actions"><button type="button" className="secondary" disabled={payoutSubmitting} onClick={() => setPayoutForm(null)}>Cancel</button><button type="submit" className="primary" disabled={payoutSubmitting}>{payoutSubmitting ? 'Uploading…' : 'Save payout'}</button></div>
                </form>
            </section>
        </div>}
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
    </>;
}

export default function App() {
    const [user, setUser] = useState(() => { try { return JSON.parse(localStorage.getItem('frameflow_user')); } catch { return null; } });
    const [page, setPage] = useState(() => window.location.hash.replace('#/', '') || 'dashboard');
    const [busy, setBusy] = useState(false);
    useEffect(() => { if (user?.role === 'editor' && (page === 'dashboard' || !page)) setPage('marketplace'); }, [user, page]);
    const navigate = (next) => { setPage(next); window.location.hash = `/${next}` };
    const logout = () => { localStorage.removeItem('frameflow_token'); localStorage.removeItem('frameflow_user'); setUser(null) };
    if (!user) return <Login onLogin={(next) => { setUser(next); setPage(next.role === 'editor' ? 'marketplace' : 'dashboard') }} />;
    return <Shell user={user} onLogout={logout} page={page} onNavigate={navigate}>{busy && <div className="busy">Working…</div>}{user.role === 'admin' ? <AdminView onBusy={setBusy} page={page} user={user} onUserUpdate={setUser} onNavigate={navigate} /> : user.role === 'editor' ? <EditorView onBusy={setBusy} page={page} user={user} onNavigate={navigate} /> : <div><Header title="Client workspace" subtitle="View and approve assigned projects." /><div className="empty">Client project tools are ready for your posted projects.</div></div>}</Shell>;
}
