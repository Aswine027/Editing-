import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import multer from 'multer';
import cron from 'node-cron';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { User, PendingSignup, Project, Submission, WalletTransaction, Payout, ProjectMessage, UserInvite, ClientPayment, MonthlyStat, DirectMessage, Invoice, InvoiceTemplate, AppNotification } from './models.js';
import { sendEmail, sendWhatsApp, mailTransport, buildWelcomeEmail, buildInvoiceEmailHtml, buildInvoiceEmailText } from './notifications.js';
import { extractPdfPlaceholders, fillSamplePdfTemplate, buildBefhueInvoicePdf, isKnownInvoiceKey } from './invoicePdf.js';

const app = express();
for (const method of ['get', 'post', 'patch', 'delete']) {
    const orig = app[method].bind(app);
    app[method] = (routePath, ...handlers) => orig(routePath, ...handlers.map((fn) =>
        typeof fn === 'function' && fn.length < 4
            ? (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next)
            : fn
    ));
}
const isVercel = Boolean(process.env.VERCEL);

const generateOtp = () => String(crypto.randomInt(100000, 1000000));
const hashOtp = (otp) => crypto.createHash('sha256').update(String(otp)).digest('hex');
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

const allowedOrigins = [
    process.env.CLIENT_URL,
    process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : null,
    process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : null,
    'http://localhost:5173'
].filter(Boolean);
app.use(cors({ origin: allowedOrigins }));
app.use(express.json());
const uploadDir = isVercel ? '/tmp/uploads' : path.resolve(process.env.UPLOAD_DIR || 'uploads');
if (!isVercel) {
    fs.mkdirSync(uploadDir, { recursive: true });
    app.use('/uploads', express.static(uploadDir));
}
const storage = isVercel
    ? multer.memoryStorage()
    : multer.diskStorage({ destination: uploadDir, filename: (_, file, cb) => cb(null, `${Date.now()}-${file.originalname.replace(/[^a-z0-9_.-]/gi, '_')}`) });
const upload = multer({ storage, limits: { fileSize: (isVercel ? 4 : 8) * 1024 * 1024 } });
app.use(async (req, res, next) => {
    try {
        await ensureReady();
        next();
    } catch (error) {
        next(error);
    }
});

const auth = (roles) => (req, res, next) => {
    try {
        const token = req.headers.authorization?.replace(/^Bearer\s+/i, '');
        if (!token) return res.status(401).json({ message: 'Authentication required' });
        req.user = jwt.verify(token, process.env.JWT_SECRET || 'dev-secret');
        if (roles && !roles.includes(req.user.role)) return res.status(403).json({ message: 'Access denied' });
        next();
    } catch { res.status(401).json({ message: 'Invalid or expired token' }); }
};

const VALID_ROLES = ['admin', 'project_manager', 'editor', 'client'];
const ROLE_LABELS = {
    admin: 'Admin',
    project_manager: 'Project Manager',
    editor: 'Editor',
    client: 'Client'
};
const roleDisplayLabel = (role, roleType) => (
    role === 'editor' ? (roleType === 'Designer' ? 'Designer' : 'Editor') : (ROLE_LABELS[role] || role)
);

const PRIMARY_ADMIN_EMAIL = 'aswineswaran35@gmail.com';
const getUserAllowedRoles = (user) => {
    if (!user) return [];
    if (user.email === PRIMARY_ADMIN_EMAIL) return [...VALID_ROLES];
    return VALID_ROLES.includes(user.role) ? [user.role] : [];
};
const formatAuthUser = (user, activeRole = user?.role) => ({
    id: user._id,
    name: user.name,
    email: user.email,
    phone: user.phone || '',
    role: activeRole,
    roleType: user.roleType || 'Editor',
    allowedRoles: getUserAllowedRoles(user)
});

app.post('/api/auth/login', async (req, res, next) => {
    try {
        const { email } = req.body;
        const normalizedEmail = email?.toLowerCase().trim();
        if (!normalizedEmail) return res.status(400).json({ message: 'Email address is required' });
        const user = await User.findOne({ email: normalizedEmail, active: true });
        if (!user) return res.status(404).json({ message: 'No active account found for this email' });
        if (user.role === 'editor' && user.emailVerified === false) return res.status(403).json({ message: 'Please verify your email first' });
        if (!mailTransport()) return res.status(503).json({ message: 'Email OTP is not configured. Set SMTP_HOST, SMTP_USER and SMTP_PASS.' });

        const otp = generateOtp();
        user.otpHash = hashOtp(otp);
        user.otpExpires = new Date(Date.now() + 10 * 60 * 1000);
        user.otpPurpose = 'login';
        await user.save();

        try {
            await sendEmail(user.email, 'Your befhue. login OTP', `Your befhue. login verification code is ${otp}. It expires in 10 minutes.`);
        } catch (mailError) {
            user.otpHash = undefined;
            user.otpExpires = undefined;
            user.otpPurpose = undefined;
            await user.save();
            throw mailError;
        }
        res.json({ otpRequired: true, email: user.email, role: user.role, message: 'A 6-digit login OTP was sent to your email.' });
    } catch (error) { next(error); }
});

app.post('/api/auth/login/otp/resend', async (req, res, next) => {
    try {
        if (!mailTransport()) return res.status(503).json({ message: 'Email OTP is not configured. Set SMTP_HOST, SMTP_USER and SMTP_PASS.' });
        const normalizedEmail = req.body.email?.toLowerCase().trim();
        const user = await User.findOne({ email: normalizedEmail, active: true });
        if (!user) return res.status(404).json({ message: 'No active account found for this email' });

        const otp = generateOtp();
        user.otpHash = hashOtp(otp);
        user.otpExpires = new Date(Date.now() + 10 * 60 * 1000);
        user.otpPurpose = 'login';
        await user.save();

        await sendEmail(user.email, 'Your befhue. login OTP', `Your befhue. login verification code is ${otp}. It expires in 10 minutes.`);
        res.json({ message: 'A new 6-digit login OTP was sent to your email.' });
    } catch (error) { next(error); }
});

app.post('/api/auth/login/otp/verify', async (req, res, next) => {
    try {
        const normalizedEmail = req.body.email?.toLowerCase().trim();
        const { otp } = req.body;
        const cleanOtp = String(otp || '').trim();
        const user = await User.findOne({ email: normalizedEmail, active: true });
        if (!user || !user.otpHash || !user.otpExpires) return res.status(400).json({ message: 'Request a new login OTP first' });
        if (user.otpPurpose !== 'login') return res.status(400).json({ message: 'Invalid OTP purpose' });
        if (user.otpExpires < new Date()) return res.status(400).json({ message: 'OTP has expired. Request a new one.' });
        if (hashOtp(cleanOtp) !== user.otpHash) return res.status(400).json({ message: 'Invalid OTP' });

        user.otpHash = undefined;
        user.otpExpires = undefined;
        user.otpPurpose = undefined;
        await user.save();

        const token = jwt.sign({ id: user._id, role: user.role, name: user.name }, process.env.JWT_SECRET || 'dev-secret', { expiresIn: '7d' });
        res.json({ token, user: formatAuthUser(user, user.role) });
    } catch (error) { next(error); }
});

app.post('/api/auth/switch-role', auth(VALID_ROLES), async (req, res, next) => {
    try {
        const nextRole = VALID_ROLES.includes(req.body.role) ? req.body.role : null;
        if (!nextRole) return res.status(400).json({ message: 'Valid workspace role is required' });
        const user = await User.findOne({ _id: req.user.id, active: true });
        if (!user) return res.status(401).json({ message: 'Account not found or inactive' });
        const allowed = getUserAllowedRoles(user);
        if (!allowed.includes(nextRole)) {
            return res.status(403).json({ message: 'You do not have access to switch to that workspace' });
        }
        const token = jwt.sign({ id: user._id, role: nextRole, name: user.name }, process.env.JWT_SECRET || 'dev-secret', { expiresIn: '7d' });
        res.json({ token, user: formatAuthUser(user, nextRole) });
    } catch (error) { next(error); }
});

app.post('/api/auth/password/forgot', async (req, res, next) => {
    try {
        const normalizedEmail = req.body.email?.toLowerCase().trim();
        const role = req.body.role;
        if (!normalizedEmail) return res.status(400).json({ message: 'Email address is required' });
        if (!mailTransport()) return res.status(503).json({ message: 'Email OTP is not configured. Set SMTP_HOST, SMTP_USER and SMTP_PASS.' });

        const user = await User.findOne({ email: normalizedEmail, active: true });
        if (!user) return res.status(404).json({ message: 'No active account found for this email' });
        if (role && VALID_ROLES.includes(role) && user.role !== role) {
            return res.status(403).json({ message: `This account is not a ${ROLE_LABELS[role] || role}` });
        }

        const otp = generateOtp();
        user.otpHash = hashOtp(otp);
        user.otpExpires = new Date(Date.now() + 10 * 60 * 1000);
        user.otpPurpose = 'reset';
        await user.save();

        try {
            await sendEmail(normalizedEmail, 'Reset your befhue. password', `Your befhue. password reset code is ${otp}. It expires in 10 minutes.`);
        } catch (mailError) {
            user.otpHash = undefined;
            user.otpExpires = undefined;
            user.otpPurpose = undefined;
            await user.save();
            throw mailError;
        }
        res.json({ message: 'A 6-digit password reset OTP was sent to your email.' });
    } catch (error) { next(error); }
});

app.post('/api/auth/password/reset', async (req, res, next) => {
    try {
        const normalizedEmail = req.body.email?.toLowerCase().trim();
        const cleanOtp = String(req.body.otp || '').trim();
        const newPassword = req.body.newPassword || '';
        if (!normalizedEmail || !cleanOtp || newPassword.length < 8) {
            return res.status(400).json({ message: 'Email, 6-digit OTP and an 8-character password are required' });
        }

        const user = await User.findOne({ email: normalizedEmail, active: true });
        if (!user || !user.otpHash || !user.otpExpires) return res.status(400).json({ message: 'Request a password reset OTP first' });
        if (user.otpExpires < new Date()) return res.status(400).json({ message: 'OTP has expired. Request a new one.' });
        if (user.otpPurpose !== 'reset') return res.status(400).json({ message: 'Invalid OTP purpose' });
        if (hashOtp(cleanOtp) !== user.otpHash) return res.status(400).json({ message: 'Invalid OTP' });

        user.password = await bcrypt.hash(newPassword, 10);
        user.otpHash = undefined;
        user.otpExpires = undefined;
        user.otpPurpose = undefined;
        if (user.role === 'editor') user.emailVerified = true;
        await user.save();

        res.json({ message: 'Password updated. You can now sign in with your new password.', role: user.role });
    } catch (error) { next(error); }
});

app.post('/api/auth/admin/signup', async (req, res) => {
    res.status(403).json({ message: 'Public signup is disabled. Ask an existing admin to create your account.' });
});

app.get('/api/me', auth(), async (req, res) => {
    const user = await User.findById(req.user.id)
        .select('-password')
        .populate('assignedEditors', '_id name email roleType')
        .lean();
    if (!user) return res.status(401).json({ message: 'Session expired. Please sign in again.' });
    const assignedClients = req.user.role === 'editor'
        ? await User.find({ role: 'client', assignedEditors: req.user.id }).select('_id name email').sort({ name: 1 }).lean()
        : [];
    const permanentEditors = req.user.role === 'client' && Array.isArray(user.assignedEditors)
        ? user.assignedEditors
        : [];
    res.json({ ...user, role: req.user.role, allowedRoles: getUserAllowedRoles(user), assignedClients, permanentEditors });
});

app.patch('/api/me', auth(VALID_ROLES), async (req, res, next) => {
    try {
        const allowed = ['name', 'email', 'phone'];
        const updates = Object.fromEntries(Object.entries(req.body).filter(([key]) => allowed.includes(key)));
        if (typeof updates.name === 'string') updates.name = updates.name.trim();
        if (typeof updates.phone === 'string') updates.phone = updates.phone.trim();
        if (updates.email) updates.email = updates.email.toLowerCase().trim();
        if (req.user.role === 'editor' && ['Editor', 'Designer'].includes(req.body.roleType)) {
            updates.roleType = req.body.roleType;
        }
        const existing = updates.email ? await User.findOne({ email: updates.email, _id: { $ne: req.user.id } }) : null;
        if (existing) return res.status(409).json({ message: 'This email is already in use' });
        const user = await User.findByIdAndUpdate(req.user.id, updates, { new: true, runValidators: true }).select('-password').lean();
        if (!user) return res.status(404).json({ message: 'Account not found' });
        res.json({ ...user, role: req.user.role, allowedRoles: getUserAllowedRoles(user) });
    } catch (error) { next(error); }
});

app.post('/api/admin/notifications/test', auth(['admin']), async (req, res, next) => {
    try {
        const admin = await User.findById(req.user.id);
        if (!admin?.email) return res.status(400).json({ message: 'Admin email is not configured' });
        await sendEmail(admin.email, 'befhue. notification test', 'This is a test notification from your befhue. admin workspace.');
        await sendWhatsApp(admin.phone, 'befhue. test message: your WhatsApp notifications are configured.');
        res.json({ message: 'Test notification sent', email: admin.email, phone: admin.phone || null });
    } catch (error) { next(error); }
});

const getPublicBaseUrl = (req) => {
    const raw = req.headers.origin || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : '') || process.env.CLIENT_URL || 'http://localhost:5173';
    return String(raw).replace(/\/$/, '');
};

const resolveAssignedManagerId = async (managerId) => {
    const clean = String(managerId || '').trim();
    if (!clean) return null;
    if (!mongoose.isValidObjectId(clean)) {
        const err = new Error('Selected manager ID is invalid');
        err.status = 400;
        throw err;
    }
    const manager = await User.findOne({ _id: clean, role: 'project_manager' }).select('_id');
    if (!manager) {
        const err = new Error('Selected manager was not found');
        err.status = 404;
        throw err;
    }
    return manager._id;
};

const createManagedUser = async (req, res, role) => {
    const name = String(req.body.name || '').trim();
    const email = String(req.body.email || '').toLowerCase().trim();
    const phone = String(req.body.phone || '').trim();
    const rawPassword = String(req.body.password || '');

    if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return res.status(400).json({ message: 'Valid name and email address are required' });
    }
    if (rawPassword && rawPassword.length < 8) {
        return res.status(400).json({ message: 'Password must be at least 8 characters' });
    }
    if (await User.findOne({ email })) {
        return res.status(409).json({ message: 'An account with this email already exists' });
    }

    const assignedManager = role === 'client' ? await resolveAssignedManagerId(req.body.assignedManager) : null;
    const rawMonthlyTarget = role === 'client' ? Number(req.body.monthlyVideoTarget || 0) : 0;
    const monthlyVideoTarget = Number.isFinite(rawMonthlyTarget) && rawMonthlyTarget >= 0 ? Math.round(rawMonthlyTarget) : 0;
    const roleType = role === 'editor' && req.body.roleType === 'Designer' ? 'Designer' : 'Editor';
    const passwordToHash = rawPassword || crypto.randomBytes(24).toString('hex');
    const created = await User.create({
        name,
        email,
        phone: phone || undefined,
        role,
        roleType,
        assignedManager,
        monthlyVideoTarget,
        password: await bcrypt.hash(passwordToHash, 10),
        active: true,
        emailVerified: true
    });

    const baseUrl = getPublicBaseUrl(req);
    const loginUrl = `${baseUrl}/#/?email=${encodeURIComponent(email)}`;
    const roleLabel = roleDisplayLabel(role, roleType);

    let emailSent = false;
    let emailError = null;
    if (mailTransport()) {
        try {
            const text = `Welcome to befhue., ${name}!\n\nYour ${roleLabel} workspace account has been created.\n\nLogin Email: ${email}\nSign in link: ${loginUrl}\n\nOpen the link above and click "Send login OTP" to receive your 6-digit login code on this email.`;
            const html = buildWelcomeEmail({
                title: 'WELCOME TO BEFHUE.',
                greeting: `Welcome to befhue., ${name}!`,
                message: `Your ${roleLabel} workspace account is ready. Click the button below to open befhue. and sign in using Email OTP with this email address.`,
                roleLabel,
                email,
                buttonLabel: 'Sign in with Email OTP →',
                actionUrl: loginUrl,
                footer: 'No password is needed — simply enter the 6-digit OTP sent to your email whenever you sign in.'
            });
            await sendEmail(email, `Welcome to befhue. — Your ${roleLabel} account is ready`, text, html);
            emailSent = true;
        } catch (err) {
            emailError = err?.message || 'Failed to send welcome email';
            console.error('Welcome email warning:', emailError);
        }
    }

    const userDoc = await User.findById(created._id).select('-password').populate('assignedManager', 'name email phone').lean();
    return res.status(201).json({ ...userDoc, loginUrl, emailSent, emailError });
};

app.post('/api/admin/admins', auth(['admin']), async (req, res, next) => {
    try {
        await createManagedUser(req, res, 'admin');
    } catch (error) { next(error); }
});

app.get('/api/admin/admins', auth(['admin']), async (req, res) => {
    res.json(await User.find({ role: 'admin' }).select('-password').sort({ name: 1 }));
});

app.patch('/api/admin/admins/:id', auth(['admin']), async (req, res) => {
    if (String(req.params.id) === String(req.user.id) && req.body.active === false) {
        return res.status(400).json({ message: 'You cannot deactivate your own admin account' });
    }
    const existingAdmin = await User.findOne({ _id: req.params.id, role: 'admin' });
    if (!existingAdmin) return res.status(404).json({ message: 'Admin not found' });
    if (existingAdmin.email === PRIMARY_ADMIN_EMAIL && req.body.active === false) {
        return res.status(403).json({ message: 'Primary admin account is permanent and cannot be deactivated' });
    }
    existingAdmin.active = Boolean(req.body.active);
    await existingAdmin.save();
    const clean = await User.findById(existingAdmin._id).select('-password');
    res.json(clean);
});

app.post('/api/admin/editors', auth(['admin']), async (req, res, next) => {
    try {
        await createManagedUser(req, res, 'editor');
    } catch (error) { next(error); }
});

app.get('/api/admin/users', auth(['admin']), async (req, res) => {
    const roleFilter = VALID_ROLES.includes(req.query.role) ? { role: req.query.role } : {};
    res.json(await User.find(roleFilter).select('-password').populate('assignedManager', 'name email phone').sort({ createdAt: -1 }));
});

app.get('/api/admin/managers', auth(['admin']), async (req, res) => {
    res.json(await User.find({ role: 'project_manager' }).select('-password').sort({ name: 1 }));
});

app.post('/api/admin/managers', auth(['admin']), async (req, res, next) => {
    try {
        await createManagedUser(req, res, 'project_manager');
    } catch (error) { next(error); }
});

app.post('/api/admin/users', auth(['admin']), async (req, res, next) => {
    try {
        const role = VALID_ROLES.includes(req.body.role) ? req.body.role : null;
        if (!role) return res.status(400).json({ message: 'Valid role is required' });
        await createManagedUser(req, res, role);
    } catch (error) { next(error); }
});

app.patch('/api/admin/users/:id', auth(['admin']), async (req, res, next) => {
    try {
        if (String(req.params.id) === String(req.user.id) && req.body.active === false) {
            return res.status(400).json({ message: 'You cannot deactivate your own account' });
        }
        const existing = await User.findById(req.params.id);
        if (!existing) return res.status(404).json({ message: 'User not found' });
        if (existing.email === PRIMARY_ADMIN_EMAIL && req.body.active === false) {
            return res.status(403).json({ message: 'Primary admin account is permanent and cannot be deactivated' });
        }
        if (typeof req.body.active === 'boolean') existing.active = req.body.active;
        if (typeof req.body.name === 'string' && req.body.name.trim()) existing.name = req.body.name.trim();
        if (typeof req.body.phone === 'string') existing.phone = req.body.phone.trim() || undefined;
        if (typeof req.body.email === 'string' && req.body.email.trim()) {
            const nextEmail = req.body.email.toLowerCase().trim();
            if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nextEmail)) {
                return res.status(400).json({ message: 'Valid email address is required' });
            }
            if (existing.email === PRIMARY_ADMIN_EMAIL && nextEmail !== PRIMARY_ADMIN_EMAIL) {
                return res.status(403).json({ message: 'Primary admin email cannot be changed' });
            }
            const conflict = await User.findOne({ email: nextEmail, _id: { $ne: existing._id } });
            if (conflict) return res.status(409).json({ message: 'This email is already in use' });
            existing.email = nextEmail;
        }
        if ('assignedManager' in req.body) {
            if (existing.role !== 'client') {
                return res.status(400).json({ message: 'Managers can only be assigned to Client accounts' });
            }
            const nextManagerId = await resolveAssignedManagerId(req.body.assignedManager);
            existing.assignedManager = nextManagerId;
            await Project.updateMany(
                { createdBy: existing._id },
                { $set: { assignedManager: nextManagerId } }
            );
        }
        if ('monthlyVideoTarget' in req.body && existing.role === 'client') {
            const val = Number(req.body.monthlyVideoTarget);
            if (!Number.isFinite(val) || val < 0) {
                return res.status(400).json({ message: 'Monthly video target must be 0 or greater' });
            }
            existing.monthlyVideoTarget = Math.round(val);
        }
        await existing.save();
        res.json(await User.findById(existing._id).select('-password').populate('assignedManager', 'name email phone'));
    } catch (error) { next(error); }
});

app.get('/api/admin/invites', auth(['admin']), async (req, res) => {
    const invites = await UserInvite.find({ usedAt: null, expiresAt: { $gt: new Date() } })
        .select('-tokenHash')
        .populate('invitedBy', 'name email')
        .populate('assignedManager', 'name email')
        .sort({ createdAt: -1 });
    const seen = new Set();
    const unique = [];
    for (const inv of invites) {
        if (seen.has(inv.email)) continue;
        seen.add(inv.email);
        unique.push(inv);
    }
    res.json(unique);
});

app.post('/api/admin/invites', auth(['admin']), async (req, res, next) => {
    try {
        const name = String(req.body.name || '').trim();
        const email = String(req.body.email || '').toLowerCase().trim();
        const role = VALID_ROLES.includes(req.body.role) ? req.body.role : null;
        if (!role || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            return res.status(400).json({ message: 'Valid email address and role are required' });
        }
        if (await User.findOne({ email })) {
            return res.status(409).json({ message: 'An account with this email already exists' });
        }

        const rawToken = crypto.randomBytes(24).toString('hex');
        const tokenHash = hashOtp(rawToken);
        const roleType = role === 'editor' && req.body.roleType === 'Designer' ? 'Designer' : 'Editor';
        const assignedManager = role === 'client' ? await resolveAssignedManagerId(req.body.assignedManager) : null;
        const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

        // Keep previous unexpired invites of the same role/roleType valid if resent,
        // while invalidating expired ones or invites whose role changed.
        await UserInvite.deleteMany({
            email,
            usedAt: null,
            $or: [
                { expiresAt: { $lte: new Date() } },
                { role: { $ne: role } },
                { roleType: { $ne: roleType } }
            ]
        });

        const invite = await UserInvite.create({
            name,
            email,
            role,
            roleType,
            assignedManager,
            tokenHash,
            invitedBy: req.user.id,
            expiresAt
        });

        const baseUrl = getPublicBaseUrl(req);
        const inviteUrl = `${baseUrl}/#/invite?token=${rawToken}`;
        const inviter = await User.findById(req.user.id).select('name email').lean();
        const inviterName = inviter?.name || inviter?.email || 'your Admin';

        let emailSent = false;
        let emailError = null;
        if (mailTransport()) {
            try {
                const roleLabel = roleDisplayLabel(role, roleType);
                const greeting = name ? `Welcome to befhue., ${name}!` : 'Welcome to befhue.!';
                const text = `${greeting}\n\nYou have been invited by ${inviterName} to join the befhue. workspace as a ${roleLabel}.\n\nOpen your invite link below to activate your account and sign in (valid for 7 days):\n${inviteUrl}\n\nAfter setup, you can sign in anytime using this email (${email}) with Email OTP.`;
                const html = buildWelcomeEmail({
                    title: 'WORKSPACE INVITATION',
                    greeting,
                    message: `You have been invited by ${inviterName} to join befhue. as a ${roleLabel}. Click the button below to activate your account and enter the workspace.`,
                    roleLabel,
                    email,
                    buttonLabel: 'Accept Invite & Sign In →',
                    actionUrl: inviteUrl,
                    footer: 'This single-use invite link expires in 7 days. Once activated, you can sign in anytime using Email OTP with this email.'
                });
                await sendEmail(email, `Welcome to befhue. — Your ${roleLabel} invite link`, text, html);
                emailSent = true;
            } catch (mailError) {
                emailError = mailError?.message || 'Failed to send invite email';
                console.error('Invite email warning:', emailError);
            }
        }

        res.status(201).json({
            invite: {
                _id: invite._id,
                name: invite.name,
                email: invite.email,
                role: invite.role,
                roleType: invite.roleType,
                expiresAt: invite.expiresAt,
                createdAt: invite.createdAt
            },
            token: rawToken,
            inviteUrl,
            emailSent,
            emailError
        });
    } catch (error) { next(error); }
});

app.delete('/api/admin/invites/:id', auth(['admin']), async (req, res) => {
    const target = await UserInvite.findById(req.params.id);
    if (!target) return res.status(404).json({ message: 'Invite not found' });
    await UserInvite.deleteMany({ email: target.email, usedAt: null });
    res.json({ message: 'Invite revoked' });
});

app.get('/api/auth/invite', async (req, res) => {
    const rawToken = String(req.query.token || '').trim();
    if (!rawToken) return res.status(400).json({ message: 'Invite token is required' });

    const invite = await UserInvite.findOne({ tokenHash: hashOtp(rawToken) });
    if (!invite) return res.status(404).json({ message: 'Invalid invite link' });
    if (invite.usedAt) return res.status(410).json({ message: 'This invite link has already been used' });
    if (invite.expiresAt < new Date()) return res.status(410).json({ message: 'This invite link has expired' });
    if (await User.findOne({ email: invite.email })) {
        return res.status(409).json({ message: 'An account with this email already exists. Sign in with Email OTP instead.' });
    }

    res.json({
        name: invite.name || '',
        email: invite.email,
        role: invite.role,
        roleType: invite.roleType,
        expiresAt: invite.expiresAt
    });
});

app.post('/api/auth/invite/accept', async (req, res, next) => {
    try {
        const rawToken = String(req.body.token || '').trim();
        const name = String(req.body.name || '').trim();
        const phone = String(req.body.phone || '').trim();
        const rawPassword = String(req.body.password || '');

        if (!rawToken || !name) {
            return res.status(400).json({ message: 'Invite token and your full name are required' });
        }
        if (rawPassword && rawPassword.length < 8) {
            return res.status(400).json({ message: 'Password must be at least 8 characters' });
        }

        const invite = await UserInvite.findOne({ tokenHash: hashOtp(rawToken) });
        if (!invite) return res.status(404).json({ message: 'Invalid invite link' });
        if (invite.usedAt) return res.status(410).json({ message: 'This invite link has already been used' });
        if (invite.expiresAt < new Date()) return res.status(410).json({ message: 'This invite link has expired' });
        if (await User.findOne({ email: invite.email })) {
            return res.status(409).json({ message: 'An account with this email already exists. Sign in with Email OTP instead.' });
        }

        const passwordToHash = rawPassword || crypto.randomBytes(24).toString('hex');
        const user = await User.create({
            name,
            email: invite.email,
            phone: phone || undefined,
            role: invite.role,
            roleType: invite.role === 'editor' ? invite.roleType : 'Editor',
            assignedManager: invite.role === 'client' ? (invite.assignedManager || null) : null,
            password: await bcrypt.hash(passwordToHash, 10),
            active: true,
            emailVerified: true
        });

        invite.usedAt = new Date();
        await invite.save();
        await UserInvite.deleteMany({ email: invite.email, _id: { $ne: invite._id }, usedAt: null });

        const token = jwt.sign({ id: user._id, role: user.role, name: user.name }, process.env.JWT_SECRET || 'dev-secret', { expiresIn: '7d' });
        res.status(201).json({ token, user: formatAuthUser(user, user.role) });
    } catch (error) { next(error); }
});

app.get('/api/admin/editors', auth(['admin', 'project_manager']), async (req, res) => {
    res.json(await User.find({ role: 'editor' }).select('-password').sort({ name: 1 }));
});

app.patch('/api/admin/editors/:id', auth(['admin']), async (req, res) => {
    const { active } = req.body;
    res.json(await User.findByIdAndUpdate(req.params.id, { active }, { new: true }).select('-password'));
});

app.get('/api/pm/client-boards', auth(['project_manager', 'admin']), async (req, res) => {
    const clients = await User.find({ role: 'client' })
        .select('-password')
        .populate('assignedManager', 'name email phone')
        .populate('assignedEditors', 'name email roleType active')
        .sort({ createdAt: -1 });
    res.json(clients);
});

app.patch('/api/pm/clients/:id/monthly-target', auth(['project_manager', 'admin']), async (req, res, next) => {
    try {
        const client = await User.findOne({ _id: req.params.id, role: 'client' });
        if (!client) return res.status(404).json({ message: 'Client not found' });
        const target = Number(req.body.monthlyVideoTarget);
        if (!Number.isFinite(target) || target < 0) {
            return res.status(400).json({ message: 'Valid monthly video count (0 or more) is required' });
        }
        client.monthlyVideoTarget = Math.round(target);
        await client.save();
        const populated = await User.findById(client._id)
            .select('-password')
            .populate('assignedManager', 'name email phone')
            .populate('assignedEditors', 'name email roleType active');
        res.json(populated);
    } catch (error) { next(error); }
});

app.get('/api/pm/clients', auth(['project_manager', 'admin']), async (req, res) => {
    const clients = await User.find({ role: 'client' })
        .select('-password')
        .populate('assignedManager', 'name email phone')
        .populate('assignedEditors', 'name email roleType active')
        .sort({ createdAt: -1 });
    res.json(clients);
});

const syncClientOpenProjects = async (clientId, editorIds) => {
    if (editorIds.length === 1) {
        await Project.updateMany(
            { createdBy: clientId, status: 'Open', assignedEditor: null },
            {
                $set: {
                    eligibleEditors: editorIds,
                    restrictedToAssignedEditors: true,
                    assignedEditor: editorIds[0],
                    status: 'In Progress',
                    acceptedAt: new Date()
                }
            }
        );
        return;
    }
    await Project.updateMany(
        { createdBy: clientId, status: 'Open' },
        { $set: { eligibleEditors: editorIds, restrictedToAssignedEditors: true } }
    );
};

app.patch('/api/pm/clients/:id/editors', auth(['project_manager', 'admin']), async (req, res, next) => {
    try {
        const client = await User.findOne({ _id: req.params.id, role: 'client' });
        if (!client) return res.status(404).json({ message: 'Client not found' });
        const rawIds = Array.isArray(req.body.editorIds) ? req.body.editorIds.filter((id) => mongoose.isValidObjectId(id)) : [];
        const validEditors = await User.find({ _id: { $in: rawIds }, role: 'editor' }).select('_id name email phone');
        const validIds = validEditors.map((ed) => ed._id);

        client.assignedEditors = validIds;
        await client.save();

        // Sync Open projects: 1 permanent editor auto-assigns immediately; 2+ split via Marketplace
        await syncClientOpenProjects(client._id, validIds);

        const populated = await User.findById(client._id)
            .select('-password')
            .populate('assignedManager', 'name email phone')
            .populate('assignedEditors', 'name email roleType active');
        res.json(populated);
    } catch (error) { next(error); }
});

app.patch('/api/pm/editors/:id/clients', auth(['project_manager', 'admin']), async (req, res, next) => {
    try {
        if (!mongoose.isValidObjectId(req.params.id)) {
            return res.status(400).json({ message: 'Invalid editor ID' });
        }
        const editor = await User.findOne({ _id: req.params.id, role: 'editor' }).select('_id name email roleType active');
        if (!editor) return res.status(404).json({ message: 'Editor not found' });

        const accessibleFilter = { role: 'client' };
        const accessibleClients = await User.find(accessibleFilter);
        const requestedClientIds = new Set(
            (Array.isArray(req.body.clientIds) ? req.body.clientIds : [])
                .filter((id) => mongoose.isValidObjectId(id))
                .map((id) => String(id))
        );

        for (const client of accessibleClients) {
            const clientIdStr = String(client._id);
            const shouldAssign = requestedClientIds.has(clientIdStr);
            const currentEditors = (client.assignedEditors || []).map((id) => String(id));
            const currentlyAssigned = currentEditors.includes(String(editor._id));
            if (shouldAssign === currentlyAssigned) continue;

            const nextEditors = shouldAssign
                ? [...currentEditors, String(editor._id)]
                : currentEditors.filter((id) => id !== String(editor._id));
            client.assignedEditors = nextEditors;
            await client.save();

            await syncClientOpenProjects(client._id, nextEditors);
        }

        const updatedClients = await User.find(accessibleFilter)
            .select('-password')
            .populate('assignedManager', 'name email phone')
            .populate('assignedEditors', 'name email roleType active')
            .sort({ createdAt: -1 });
        res.json({ editor, clients: updatedClients });
    } catch (error) { next(error); }
});

app.patch('/api/pm/editors/:id/rate', auth(['project_manager', 'admin']), async (req, res, next) => {
    try {
        if (!mongoose.isValidObjectId(req.params.id)) {
            return res.status(400).json({ message: 'Invalid editor ID' });
        }
        const rawRate = Number(req.body.ratePerVideo);
        if (!Number.isFinite(rawRate) || rawRate < 0) {
            return res.status(400).json({ message: 'Valid pay per video (0 or more) is required' });
        }
        const editor = await User.findOneAndUpdate(
            { _id: req.params.id, role: 'editor' },
            { $set: { ratePerVideo: Math.round(rawRate) } },
            { new: true }
        ).select('-password');
        if (!editor) return res.status(404).json({ message: 'Editor not found' });
        res.json(editor);
    } catch (error) { next(error); }
});

const sanitizeProjectForRole = (doc, role) => {
    if (!doc || role !== 'editor') return doc;
    const plain = typeof doc.toObject === 'function' ? doc.toObject() : { ...doc };
    delete plain.amount;
    return plain;
};

app.get('/api/projects', auth(VALID_ROLES), async (req, res) => {
    let query = {};
    if (req.user.role === 'editor') {
        const assignedClients = await User.find({ role: 'client', assignedEditors: req.user.id }).select('_id').lean();
        const assignedClientIds = assignedClients.map((c) => c._id);
        if (assignedClientIds.length > 0) {
            query = {
                $or: [
                    { assignedEditor: req.user.id },
                    { status: 'Open', eligibleEditors: req.user.id }
                ]
            };
        } else {
            query = {
                $or: [
                    { assignedEditor: req.user.id },
                    { status: 'Open', eligibleEditors: req.user.id },
                    {
                        status: 'Open',
                        restrictedToAssignedEditors: { $ne: true },
                        $or: [{ eligibleEditors: { $exists: false } }, { eligibleEditors: { $size: 0 } }]
                    }
                ]
            };
        }
    }
    if (req.user.role === 'client') query = { createdBy: req.user.id };
    const projects = await Project.find(query)
        .populate('assignedEditor', 'name email')
        .populate('assignedManager', 'name email')
        .populate('eligibleEditors', 'name email')
        .populate('createdBy', 'name email')
        .sort({ createdAt: -1 });
    res.json(req.user.role === 'editor' ? projects.map((p) => sanitizeProjectForRole(p, req.user.role)) : projects);
});

const resolveManagerAndAdminTargets = async (assignedManagerId = null) => {
    const [admins, managers] = await Promise.all([
        User.find({ active: true, $or: [{ role: 'admin' }, { allowedRoles: 'admin' }] }).select('_id').lean(),
        assignedManagerId
            ? User.find({ active: true, $or: [{ _id: assignedManagerId }, { allowedRoles: 'project_manager' }] }).select('_id').lean()
            : User.find({ active: true, $or: [{ role: 'project_manager' }, { allowedRoles: 'project_manager' }] }).select('_id').lean()
    ]);
    return [
        ...admins.map((a) => ({ userId: a._id, role: 'admin' })),
        ...managers.map((m) => ({ userId: m._id, role: 'project_manager' }))
    ];
};

const createDesktopNotifications = async (targets, { type, title, body, route = '#/dashboard', projectId = null }) => {
    try {
        const seen = new Set();
        const docs = [];
        for (const t of targets) {
            if (!t?.userId || !t?.role) continue;
            const key = `${String(t.userId)}:${t.role}`;
            if (seen.has(key)) continue;
            seen.add(key);
            docs.push({
                recipient: t.userId,
                recipientRole: t.role,
                type,
                title,
                body,
                route: t.route || route,
                projectId
            });
        }
        if (docs.length > 0) {
            await AppNotification.insertMany(docs);
        }
    } catch (err) {
        console.error('Desktop notification insert warning:', err?.message || err);
    }
};

app.get('/api/projects/:id', auth(VALID_ROLES), async (req, res) => {
    const project = await Project.findById(req.params.id)
        .populate('assignedEditor', 'name email')
        .populate('assignedManager', 'name email')
        .populate('eligibleEditors', 'name email')
        .populate('createdBy', 'name email');
    if (!project) return res.status(404).json({ message: 'Project not found' });
    if (req.user.role === 'client' && String(project.createdBy?._id || project.createdBy) !== String(req.user.id)) {
        return res.status(403).json({ message: 'Access denied' });
    }
    if (req.user.role === 'editor') {
        const assignedClients = await User.find({ role: 'client', assignedEditors: req.user.id }).select('_id').lean();
        const assignedClientIds = assignedClients.map((c) => String(c._id));
        const isAssigned = String(project.assignedEditor?._id || project.assignedEditor) === String(req.user.id);
        const isEligible = project.eligibleEditors?.some((ed) => String(ed._id || ed) === String(req.user.id));
        const isUnrestrictedOpen = assignedClientIds.length === 0
            && project.status === 'Open'
            && !project.restrictedToAssignedEditors
            && (!project.eligibleEditors || project.eligibleEditors.length === 0);
        if (!isAssigned && !(project.status === 'Open' && (isEligible || isUnrestrictedOpen))) {
            return res.status(403).json({ message: 'Access denied' });
        }
    }
    res.json(sanitizeProjectForRole(project, req.user.role));
});

const formatServerDeadline = (value) => new Date(value).toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
    timeZone: 'Asia/Kolkata'
});

const serializeUploadedMedia = (file) => (
    file ? (isVercel ? `data:${file.mimetype};base64,${file.buffer.toString('base64')}` : `/uploads/${file.filename}`) : null
);

app.post('/api/projects', auth(['admin', 'client']), upload.single('briefVoice'), async (req, res, next) => {
    try {
        const name = String(req.body.name || '').trim();
        const clientName = String(req.body.clientName || req.user.name || 'Client').trim();
        const footageLink = String(req.body.footageLink || '').trim();
        const referenceLink = String(req.body.referenceLink || '').trim();
        const amount = req.body.amount !== undefined && req.body.amount !== '' ? Number(req.body.amount) : 0;
        const deadline = new Date(req.body.deadline);
        const rawDescription = String(req.body.description || '').trim();
        const briefVoiceUrl = serializeUploadedMedia(req.file);

        if (!name || !footageLink || Number.isNaN(amount) || amount < 0 || Number.isNaN(deadline.getTime())) {
            return res.status(400).json({ message: 'Project name, footage link, valid amount and deadline are required' });
        }
        if (!rawDescription && !briefVoiceUrl) {
            return res.status(400).json({ message: 'Provide a project brief in text or record a voice brief' });
        }

        const description = rawDescription || 'Voice brief attached';
        const creator = await User.findById(req.user.id).select('role assignedManager assignedEditors');
        let createdBy = req.user.id;
        let resolvedClientName = clientName;
        let assignedManager = null;
        if ('assignedManager' in req.body && req.body.assignedManager) {
            assignedManager = await resolveAssignedManagerId(req.body.assignedManager);
        } else {
            assignedManager = creator?.assignedManager || null;
        }
        const isClientUpload = req.user.role === 'client';
        let restrictedToAssignedEditors = isClientUpload;
        let eligibleEditors = [];

        if (isClientUpload && creator?.assignedEditors?.length) {
            const activeEditors = await User.find({
                _id: { $in: creator.assignedEditors },
                role: 'editor',
                active: true
            }).select('_id').lean();
            const activeEditorIds = new Set(activeEditors.map((editor) => String(editor._id)));
            eligibleEditors = creator.assignedEditors.filter((editorId) => activeEditorIds.has(String(editorId)));
        }

        if (['admin', 'project_manager'].includes(req.user.role) && req.body.clientId) {
            if (!mongoose.isValidObjectId(req.body.clientId)) {
                return res.status(400).json({ message: 'Selected client ID is invalid' });
            }
            const targetClient = await User.findOne({ _id: req.body.clientId, role: 'client' }).select('name assignedManager assignedEditors');
            if (!targetClient) {
                return res.status(404).json({ message: 'Selected client was not found' });
            }
            createdBy = targetClient._id;
            if (!req.body.clientName || !String(req.body.clientName).trim()) resolvedClientName = targetClient.name;
            if (!assignedManager) assignedManager = targetClient.assignedManager || null;
            restrictedToAssignedEditors = true;
            eligibleEditors = targetClient.assignedEditors || [];
        }

        const autoAssignedEditorId = restrictedToAssignedEditors && eligibleEditors.length === 1
            ? eligibleEditors[0]
            : null;

        const project = await Project.create({
            name,
            clientName: resolvedClientName,
            footageLink,
            referenceLink,
            amount,
            description,
            briefVoiceUrl,
            deadline,
            createdBy,
            assignedManager,
            eligibleEditors,
            restrictedToAssignedEditors,
            assignedEditor: autoAssignedEditorId,
            acceptedAt: autoAssignedEditorId ? new Date() : null,
            status: autoAssignedEditorId ? 'In Progress' : 'Open'
        });
        const editors = restrictedToAssignedEditors
            ? await User.find({ _id: { $in: eligibleEditors }, role: 'editor', active: true })
            : await (async () => {
                const busyEditorIds = await User.distinct('assignedEditors', { role: 'client' });
                return User.find({ role: 'editor', active: true, _id: { $nin: busyEditorIds } });
            })();
        const baseUrl = getPublicBaseUrl(req);
        const deadlineLabel = formatServerDeadline(project.deadline);

        await Promise.allSettled(editors.map((editor) => {
            const loginUrl = `${baseUrl}/#/?email=${encodeURIComponent(editor.email)}`;
            const isPermanentDirect = autoAssignedEditorId && String(autoAssignedEditorId) === String(editor._id);
            return sendWhatsApp(editor.phone, isPermanentDirect
                ? `Assigned to you (${project.clientName}): ${project.name}. Deadline: ${deadlineLabel}. Open befhue.: ${loginUrl}`
                : `New project: ${project.name}. Deadline: ${deadlineLabel}. Login to befhue. to claim it: ${loginUrl}`);
        }));
        const populatedProject = await Project.findById(project._id)
            .populate('assignedEditor', 'name email')
            .populate('eligibleEditors', 'name email')
            .populate('createdBy', 'name email');

        const monitorTargets = await resolveManagerAndAdminTargets(project.assignedManager);
        const editorTargets = editors.map((ed) => ({
            userId: ed._id,
            role: 'editor',
            route: autoAssignedEditorId && String(autoAssignedEditorId) === String(ed._id) ? '#/projects' : '#/marketplace'
        }));
        await createDesktopNotifications(editorTargets, {
            type: 'project_uploaded',
            title: autoAssignedEditorId
                ? 'New Project Assigned to You'
                : restrictedToAssignedEditors && eligibleEditors.length > 1
                    ? 'New Project from Your Assigned Client'
                    : 'New Video Uploaded',
            body: autoAssignedEditorId
                ? `${project.clientName} uploaded "${project.name}" — it is assigned directly to you (Due: ${deadlineLabel})`
                : restrictedToAssignedEditors && eligibleEditors.length > 1
                    ? `${project.clientName} uploaded "${project.name}" — it is available to your assigned team to claim (Due: ${deadlineLabel})`
                    : `${project.clientName} uploaded "${project.name}" (Due: ${deadlineLabel})`,
            route: '#/projects',
            projectId: project._id
        });
        await createDesktopNotifications(monitorTargets, {
            type: 'project_uploaded',
            title: restrictedToAssignedEditors && eligibleEditors.length === 0
                ? 'New Client Project — Assign Editor'
                : 'New Client Project',
            body: restrictedToAssignedEditors && eligibleEditors.length === 0
                ? `${project.clientName} uploaded "${project.name}" — no active permanent editor is assigned`
                : `${project.clientName} uploaded "${project.name}" and it has been routed to the assigned editor${eligibleEditors.length === 1 ? '' : ' team'} (Due: ${deadlineLabel})`,
            route: '#/projects',
            projectId: project._id
        });

        res.status(201).json(populatedProject);
    } catch (error) { next(error); }
});

app.patch('/api/projects/:id', auth(['admin', 'project_manager', 'client']), upload.single('briefVoice'), async (req, res, next) => {
    try {
        const existing = await Project.findById(req.params.id);
        if (!existing) return res.status(404).json({ message: 'Project not found' });
        if (req.user.role === 'client' && String(existing.createdBy) !== String(req.user.id)) {
            return res.status(403).json({ message: 'Access denied' });
        }
        const allowed = ['name', 'clientName', 'footageLink', 'referenceLink', 'amount', 'description', 'deadline'];
        const update = Object.fromEntries(Object.entries(req.body).filter(([key]) => allowed.includes(key)));
        if (typeof update.name === 'string') update.name = update.name.trim();
        if (typeof update.clientName === 'string') update.clientName = update.clientName.trim();
        if (typeof update.footageLink === 'string') update.footageLink = update.footageLink.trim();
        if (typeof update.referenceLink === 'string') update.referenceLink = update.referenceLink.trim();
        if (typeof update.description === 'string') update.description = update.description.trim();
        if (update.amount !== undefined) update.amount = Number(update.amount);
        if (req.file) {
            update.briefVoiceUrl = serializeUploadedMedia(req.file);
        } else if (req.body.removeVoice === 'true' || req.body.removeVoice === true) {
            update.briefVoiceUrl = null;
        }
        const nextDesc = update.description !== undefined ? update.description : existing.description;
        const nextVoice = update.briefVoiceUrl !== undefined ? update.briefVoiceUrl : existing.briefVoiceUrl;
        if (!nextDesc && !nextVoice) {
            return res.status(400).json({ message: 'Provide a project brief in text or keep/record a voice brief' });
        }
        if (update.description === '' && nextVoice) update.description = 'Voice brief attached';
        if (['admin', 'project_manager'].includes(req.user.role) && 'assignedManager' in req.body) {
            update.assignedManager = await resolveAssignedManagerId(req.body.assignedManager);
        }
        const project = await Project.findByIdAndUpdate(req.params.id, update, { new: true, runValidators: true })
            .populate('assignedEditor', 'name email')
            .populate('assignedManager', 'name email');
        res.json(project);
    } catch (error) { next(error); }
});

app.patch('/api/projects/:id/assign-editor', auth(['project_manager', 'admin']), async (req, res, next) => {
    try {
        if (!mongoose.isValidObjectId(req.params.id)) {
            return res.status(400).json({ message: 'Invalid project ID' });
        }
        const project = await Project.findById(req.params.id);
        if (!project) return res.status(404).json({ message: 'Project not found' });

        const rawEditorId = String(req.body.editorId || '').trim();
        if (!rawEditorId) {
            project.assignedEditor = null;
            project.eligibleEditors = [];
            project.restrictedToAssignedEditors = true;
            project.acceptedAt = null;
            if (project.status === 'In Progress') project.status = 'Open';
            await project.save();
            const unPop = await Project.findById(project._id)
                .populate('assignedEditor', 'name email')
                .populate('assignedManager', 'name email')
                .populate('eligibleEditors', 'name email')
                .populate('createdBy', 'name email');
            return res.json(unPop);
        }

        if (!mongoose.isValidObjectId(rawEditorId)) {
            return res.status(400).json({ message: 'Invalid editor ID' });
        }
        const editor = await User.findOne({ _id: rawEditorId, role: 'editor', active: true }).select('_id name email phone');
        if (!editor) return res.status(404).json({ message: 'Active editor not found' });

        project.assignedEditor = editor._id;
        project.eligibleEditors = [editor._id];
        project.restrictedToAssignedEditors = true;
        if (!project.acceptedAt) project.acceptedAt = new Date();
        if (project.status === 'Open') project.status = 'In Progress';
        await project.save();

        const deadlineLabel = formatServerDeadline(project.deadline);
        const baseUrl = getPublicBaseUrl(req);
        const loginUrl = `${baseUrl}/#/?email=${encodeURIComponent(editor.email)}`;
        await Promise.allSettled([
            sendWhatsApp(editor.phone, `New project assigned to you (${project.clientName}): ${project.name}. Deadline: ${deadlineLabel}. Open befhue.: ${loginUrl}`),
            createDesktopNotifications([{ userId: editor._id, role: 'editor', route: '#/projects' }], {
                type: 'project_uploaded',
                title: 'New Project Assigned to You',
                body: `Project Manager assigned "${project.name}" (${project.clientName}) — Due: ${deadlineLabel}`,
                route: '#/projects',
                projectId: project._id
            })
        ]);

        const populated = await Project.findById(project._id)
            .populate('assignedEditor', 'name email')
            .populate('assignedManager', 'name email')
            .populate('eligibleEditors', 'name email')
            .populate('createdBy', 'name email');
        res.json(populated);
    } catch (error) { next(error); }
});

app.post('/api/projects/:id/claim', auth(['editor']), async (req, res, next) => {
    try {
        const existing = await Project.findById(req.params.id);
        if (!existing) return res.status(404).json({ message: 'Project not found' });
        const isEligible = existing.eligibleEditors?.some((ed) => String(ed) === String(req.user.id));
        const isRestricted = existing.restrictedToAssignedEditors || (existing.eligibleEditors && existing.eligibleEditors.length > 0);
        if (isRestricted && !isEligible) {
            return res.status(403).json({ message: 'Only a Project Manager can assign this project' });
        }
        if (existing.deadline && new Date(existing.deadline) <= new Date()) {
            return res.status(400).json({ message: 'This project deadline has already passed' });
        }

        const project = await Project.findOneAndUpdate(
            { _id: req.params.id, status: 'Open', assignedEditor: null },
            { $set: { status: 'In Progress', assignedEditor: req.user.id, acceptedAt: new Date() } },
            { new: true }
        );
        if (!project) return res.status(409).json({ message: 'This project was just accepted by another editor' });

        const [editor, admins] = await Promise.all([
            User.findById(req.user.id).select('name email phone'),
            User.find({ role: 'admin', active: true }).select('name email phone')
        ]);

        const editorName = editor?.name || 'An editor';
        const deadline = formatServerDeadline(project.deadline);
        const whatsappText = `befhue.: “${project.name}” was claimed by ${editorName} (${editor?.phone || editor?.email || 'editor'}). Deadline: ${deadline}. Amount: ₹${project.amount}.`;

        await Promise.allSettled(admins.map((admin) => sendWhatsApp(admin.phone, whatsappText)));

        res.json(sanitizeProjectForRole(project, req.user.role));
    } catch (error) { next(error); }
});

app.post('/api/projects/:id/submissions', auth(['editor']), async (req, res, next) => {
    try {
        const project = await Project.findOne({ _id: req.params.id, assignedEditor: req.user.id });
        if (!project) return res.status(403).json({ message: 'You are not assigned to this project' });
        if (!['In Progress', 'Revision Requested'].includes(project.status)) {
            return res.status(409).json({ message: 'This project has already been submitted for review' });
        }
        if (project.deadline && new Date() > new Date(project.deadline)) {
            return res.status(400).json({ message: 'Submission time expired (00:00:00). Contact admin to extend the deadline.' });
        }
        const finalLink = normalizeSubmissionLink(req.body.link);
        if (!isValidSubmissionLink(finalLink)) {
            return res.status(400).json({ message: 'Only a valid Google Drive or YouTube video/folder link is allowed' });
        }
        const submission = await Submission.create({ project: project._id, editor: req.user.id, link: finalLink, status: 'Submitted' });
        project.status = 'Submitted';
        project.adminApproved = false;
        await project.save();

        const [editor, projectClient] = await Promise.all([
            User.findById(req.user.id).select('name email'),
            User.findById(project.createdBy).select('name email phone role')
        ]);
        const editorLabel = editor?.name || 'An editor';
        const recipientPhone = projectClient?.role === 'client' ? projectClient.phone : null;
        const monitorTargets = await resolveManagerAndAdminTargets(project.assignedManager);
        const clientTargets = projectClient ? [{ userId: projectClient._id, role: 'client', route: '#/review' }] : [];
        await Promise.allSettled([
            ...(recipientPhone ? [sendWhatsApp(recipientPhone, `befhue.: ${editorLabel} uploaded "${project.name}" to your Review Queue. Link: ${finalLink}`)] : []),
            createDesktopNotifications([...clientTargets, ...monitorTargets], {
                type: 'review_submitted',
                title: 'Video Ready for Review',
                body: `${editorLabel} uploaded "${project.name}" for review`,
                route: '#/review',
                projectId: project._id
            })
        ]);

        res.status(201).json(submission);
    } catch (error) { next(error); }
});

app.get('/api/submissions', auth(VALID_ROLES), async (req, res) => {
    let query = {};
    if (req.user.role === 'editor') query.editor = req.user.id;
    if (req.user.role === 'client') {
        const projects = await Project.find({ createdBy: req.user.id }).select('_id');
        query.project = { $in: projects.map((item) => item._id) };
    }
    const submissions = await Submission.find(query).populate('project').populate('editor', 'name email').sort({ createdAt: -1 });
    if (req.user.role === 'editor') {
        return res.json(submissions.map((sub) => {
            const plain = sub.toObject();
            if (plain.project && typeof plain.project === 'object') {
                delete plain.project.amount;
            }
            return plain;
        }));
    }
    res.json(submissions);
});

app.patch('/api/submissions/:id/review', auth(['admin', 'project_manager']), upload.single('voiceNote'), async (req, res, next) => {
    try {
        const submission = await Submission.findById(req.params.id).populate('project').populate('editor');
        if (!submission) return res.status(404).json({ message: 'Submission not found' });
        const { action, comment, deadline } = req.body;
        if (action === 'revision') {
            const trimmedComment = (comment || '').trim();
            if (!trimmedComment && !req.file) {
                return res.status(400).json({ message: 'Record a voice message or enter rework notes' });
            }
            submission.status = 'Revision Requested';
            submission.comment = trimmedComment || 'Voice rework instructions attached';
            submission.voiceNoteUrl = req.file
                ? (isVercel ? `data:${req.file.mimetype};base64,${req.file.buffer.toString('base64')}` : `/uploads/${req.file.filename}`)
                : null;
            submission.project.status = 'Revision Requested';
            submission.project.adminApproved = false;
            if (deadline) {
                const parsedDeadline = new Date(deadline);
                if (!Number.isNaN(parsedDeadline.getTime())) submission.project.deadline = parsedDeadline;
            }
            await Promise.all([submission.save(), submission.project.save()]);
            await Promise.allSettled([
                sendWhatsApp(submission.editor?.phone, `Rework requested for ${submission.project.name}: ${submission.comment}`)
            ]);
        } else if (action === 'approve') {
            submission.status = 'Approved'; submission.project.status = 'Admin Approved'; submission.project.adminApproved = true;
            await Promise.all([submission.save(), submission.project.save()]);
        } else return res.status(400).json({ message: 'Action must be revision or approve' });
        res.json(submission);
    } catch (error) { next(error); }
});

app.post('/api/projects/:id/client-approve', auth(['admin', 'project_manager', 'client']), async (req, res, next) => {
    try {
        const project = await Project.findById(req.params.id);
        if (!project) return res.status(404).json({ message: 'Project not found' });
        if (req.user.role === 'client' && String(project.createdBy) !== String(req.user.id)) {
            return res.status(403).json({ message: 'Access denied' });
        }
        if (!['Submitted', 'Admin Approved'].includes(project.status) && !project.adminApproved) {
            return res.status(400).json({ message: 'Editor submission is required before approval' });
        }
        if (project.status === 'Completed') return res.status(409).json({ message: 'Project already completed' });
        project.adminApproved = true;
        project.clientApproved = true;
        project.status = 'Completed';
        const reviewRating = Number(req.body.rating);
        const editorGoods = String(req.body.goods ?? req.body.editorGoods ?? '').trim();
        const editorBads = String(req.body.bads ?? req.body.editorBads ?? '').trim();
        const reviewComment = String(req.body.comment || '').trim();
        const hasValidRating = Number.isInteger(reviewRating) && reviewRating >= 1 && reviewRating <= 5;
        if (hasValidRating) project.clientReviewRating = reviewRating;
        if (editorGoods || 'goods' in req.body || 'editorGoods' in req.body) project.clientEditorGoods = editorGoods;
        if (editorBads || 'bads' in req.body || 'editorBads' in req.body) project.clientEditorBads = editorBads;
        if (reviewComment || 'comment' in req.body) project.clientReviewComment = reviewComment;
        if (hasValidRating || editorGoods || editorBads || reviewComment) {
            project.clientReviewedAt = new Date();
        }
        const latestSub = await Submission.findOne({ project: project._id }).sort({ createdAt: -1 });
        if (latestSub && latestSub.status !== 'Approved') {
            latestSub.status = 'Approved';
            await latestSub.save();
        }
        const assignedEditorDoc = project.assignedEditor
            ? await User.findById(project.assignedEditor).select('ratePerVideo').lean()
            : null;
        const editorCreditAmount = Number(assignedEditorDoc?.ratePerVideo || 0) > 0
            ? Number(assignedEditorDoc.ratePerVideo)
            : 0;
        await Promise.all([
            project.save(),
            project.assignedEditor && editorCreditAmount > 0
                ? WalletTransaction.create({ editor: project.assignedEditor, project: project._id, amount: editorCreditAmount, type: 'credit' })
                : Promise.resolve()
        ]);
        const approveMonitors = await resolveManagerAndAdminTargets(project.assignedManager);
        const approveEditorTarget = project.assignedEditor ? [{ userId: project.assignedEditor, role: 'editor', route: '#/projects' }] : [];
        await createDesktopNotifications([...approveEditorTarget, ...approveMonitors], {
            type: 'client_approved',
            title: 'Video Approved by Client',
            body: `${project.clientName} approved "${project.name}"`,
            route: '#/projects',
            projectId: project._id
        });
        res.json(project);
    } catch (error) { next(error); }
});

app.post('/api/projects/:id/client-rework', auth(['client']), upload.single('voiceNote'), async (req, res, next) => {
    try {
        const project = await Project.findById(req.params.id).populate('assignedEditor', 'name email phone');
        if (!project) return res.status(404).json({ message: 'Project not found' });
        if (String(project.createdBy) !== String(req.user.id)) {
            return res.status(403).json({ message: 'Access denied' });
        }
        if (!['Submitted', 'Admin Approved', 'Revision Requested'].includes(project.status)) {
            return res.status(400).json({ message: 'Rework can only be requested after the editor submits a video' });
        }
        const text = String(req.body.text || req.body.comment || '').trim();
        if (!text && !req.file) {
            return res.status(400).json({ message: 'Type rework instructions or record a voice note' });
        }
        const voiceNoteUrl = serializeUploadedMedia(req.file);

        const latestSub = await Submission.findOne({ project: project._id }).sort({ createdAt: -1 });
        if (latestSub) {
            latestSub.status = 'Revision Requested';
            latestSub.comment = text || 'Voice rework instructions sent by client';
            if (voiceNoteUrl) latestSub.voiceNoteUrl = voiceNoteUrl;
            await latestSub.save();
        }

        project.status = 'Revision Requested';
        project.adminApproved = false;
        if (req.body.deadline) {
            const parsedDeadline = new Date(req.body.deadline);
            if (!Number.isNaN(parsedDeadline.getTime())) project.deadline = parsedDeadline;
        }
        await project.save();

        const message = await ProjectMessage.create({
            project: project._id,
            sender: req.user.id,
            senderRole: 'client',
            text: text || 'Voice rework instructions attached',
            voiceNoteUrl
        });
        const populatedMsg = await ProjectMessage.findById(message._id).populate('sender', 'name role');

        if (project.assignedEditor?.phone) {
            const noteText = text || 'Voice rework message attached';
            await Promise.allSettled([
                sendWhatsApp(project.assignedEditor?.phone, `Client requested rework for ${project.name}: ${noteText}`)
            ]);
        }
        const reworkMonitors = await resolveManagerAndAdminTargets(project.assignedManager);
        const reworkEditorTarget = project.assignedEditor?._id ? [{ userId: project.assignedEditor._id, role: 'editor', route: '#/projects' }] : [];
        await createDesktopNotifications([...reworkEditorTarget, ...reworkMonitors], {
            type: 'client_rework',
            title: 'Rework Requested by Client',
            body: `${project.clientName} requested rework on "${project.name}"${text ? `: ${text.slice(0, 80)}` : ''}`,
            route: '#/projects',
            projectId: project._id
        });

        res.status(201).json({ project, message: populatedMsg });
    } catch (error) { next(error); }
});

app.post('/api/projects/:id/client-review', auth(['client']), async (req, res, next) => {
    try {
        const project = await Project.findById(req.params.id);
        if (!project) return res.status(404).json({ message: 'Project not found' });
        if (String(project.createdBy) !== String(req.user.id)) {
            return res.status(403).json({ message: 'Access denied' });
        }
        if (!['Submitted', 'Admin Approved', 'Completed'].includes(project.status)) {
            return res.status(400).json({ message: 'You can review this video once it has been delivered for your approval' });
        }
        const rating = Number(req.body.rating);
        const goods = String(req.body.goods ?? req.body.editorGoods ?? '').trim();
        const bads = String(req.body.bads ?? req.body.editorBads ?? '').trim();
        const comment = String(req.body.comment || '').trim();
        const hasValidRating = Number.isInteger(rating) && rating >= 1 && rating <= 5;
        if (!comment && !goods && !bads && !hasValidRating) {
            return res.status(400).json({ message: 'Rate the editor or write their goods, bads, or feedback comment' });
        }
        if (hasValidRating) {
            project.clientReviewRating = rating;
        }
        if (goods || 'goods' in req.body || 'editorGoods' in req.body) project.clientEditorGoods = goods;
        if (bads || 'bads' in req.body || 'editorBads' in req.body) project.clientEditorBads = bads;
        if (comment || 'comment' in req.body) project.clientReviewComment = comment;
        project.clientReviewedAt = new Date();
        await project.save();
        res.json(project);
    } catch (error) { next(error); }
});

app.get('/api/admin/client-reviews', auth(['admin', 'project_manager']), async (req, res) => {
    const reviewedProjects = await Project.find({
        $or: [
            { clientReviewedAt: { $ne: null } },
            { clientReviewComment: { $nin: ['', null] } },
            { clientEditorGoods: { $nin: ['', null] } },
            { clientEditorBads: { $nin: ['', null] } }
        ]
    })
        .populate('createdBy', 'name email phone')
        .populate('assignedEditor', 'name email roleType')
        .populate('assignedManager', 'name email')
        .sort({ clientReviewedAt: -1, updatedAt: -1 })
        .lean();

    const projectIds = reviewedProjects.map((p) => p._id);
    const submissions = await Submission.find({ project: { $in: projectIds } }).sort({ createdAt: -1 }).lean();
    const latestLinkByProject = {};
    for (const sub of submissions) {
        const pid = String(sub.project);
        if (!latestLinkByProject[pid]) latestLinkByProject[pid] = sub.link;
    }

    res.json(reviewedProjects.map((proj) => ({
        ...proj,
        videoLink: latestLinkByProject[String(proj._id)] || null
    })));
});

app.get('/api/wallet', auth(['editor']), async (req, res) => {
    const transactions = await WalletTransaction.find({ editor: req.user.id }).populate('project', 'name').sort({ createdAt: -1 });
    const credits = transactions.filter((item) => item.type === 'credit').reduce((sum, item) => sum + item.amount, 0);
    const payouts = transactions.filter((item) => item.type === 'payout').reduce((sum, item) => sum + item.amount, 0);
    const payments = await Payout.find({ editor: req.user.id }).sort({ createdAt: -1 });
    res.json({ balance: credits - payouts, transactions, payments });
});

app.get('/api/client/payments', auth(['client']), async (req, res) => {
    const list = await ClientPayment.find({ client: req.user.id })
        .populate('project', 'name clientName amount status')
        .sort({ createdAt: -1 });
    res.json(list);
});

app.post('/api/client/payments', auth(['client']), upload.single('screenshot'), async (req, res, next) => {
    const cleanupUploadedFile = async () => {
        if (!isVercel && req.file?.path) {
            await fs.promises.unlink(req.file.path).catch(() => undefined);
        }
    };
    try {
        const amount = req.body.amount !== undefined && req.body.amount !== '' ? Number(req.body.amount) : 0;
        const transactionId = String(req.body.transactionId || '').trim();
        const paymentMethod = String(req.body.paymentMethod || 'UPI / Bank').trim() || 'UPI / Bank';
        const note = String(req.body.note || '').trim();
        const projectId = String(req.body.projectId || '').trim();

        if (!Number.isFinite(amount) || amount <= 0) {
            await cleanupUploadedFile();
            return res.status(400).json({ message: 'Valid payment amount greater than 0 is required' });
        }
        if (req.file && !req.file.mimetype?.startsWith('image/')) {
            await cleanupUploadedFile();
            return res.status(400).json({ message: 'Screenshot must be an image file' });
        }

        let linkedProject = null;
        if (projectId) {
            if (!mongoose.isValidObjectId(projectId)) {
                await cleanupUploadedFile();
                return res.status(400).json({ message: 'Invalid project selected' });
            }
            const proj = await Project.findOne({ _id: projectId, createdBy: req.user.id }).select('_id');
            if (!proj) {
                await cleanupUploadedFile();
                return res.status(404).json({ message: 'Selected project not found' });
            }
            linkedProject = proj._id;
        }

        const screenshotUrl = serializeUploadedMedia(req.file);
        const created = await ClientPayment.create({
            client: req.user.id,
            project: linkedProject,
            amount,
            transactionId,
            paymentMethod,
            screenshotUrl,
            note,
            status: 'Paid'
        });
        const populated = await ClientPayment.findById(created._id)
            .populate('project', 'name clientName amount status')
            .populate('client', 'name email phone assignedManager');
        const payMonitors = await resolveManagerAndAdminTargets(populated?.client?.assignedManager || null);
        await createDesktopNotifications(payMonitors, {
            type: 'client_payment',
            title: 'Client Payment Submitted',
            body: `${populated?.client?.name || 'Client'} submitted ₹${amount}${populated?.project?.name ? ` for "${populated.project.name}"` : ''}`,
            route: '#/payments',
            projectId: linkedProject
        });
        res.status(201).json(populated);
    } catch (error) {
        await cleanupUploadedFile();
        next(error);
    }
});

app.get('/api/admin/client-payments', auth(['admin', 'project_manager']), async (req, res) => {
    const payments = await ClientPayment.find({})
        .populate({
            path: 'client',
            select: 'name email phone assignedManager',
            populate: { path: 'assignedManager', select: 'name email' }
        })
        .populate('project', 'name clientName amount status')
        .sort({ createdAt: -1 });
    res.json(payments);
});

app.patch('/api/admin/client-payments/:id', auth(['admin', 'project_manager']), async (req, res) => {
    const nextStatus = ['Pending Verification', 'Paid', 'Rejected'].includes(req.body.status) ? req.body.status : null;
    if (!nextStatus) return res.status(400).json({ message: 'Invalid payment status' });
    const updated = await ClientPayment.findByIdAndUpdate(
        req.params.id,
        { status: nextStatus },
        { new: true }
    )
        .populate({
            path: 'client',
            select: 'name email phone assignedManager',
            populate: { path: 'assignedManager', select: 'name email' }
        })
        .populate('project', 'name clientName amount status');
    if (!updated) return res.status(404).json({ message: 'Client payment not found' });
    res.json(updated);
});

app.get('/api/admin/payments', auth(['admin']), async (req, res) => {
    const editors = await User.find({ role: 'editor' }).select('name email');
    const payments = await Promise.all(editors.map(async (editor) => {
        const transactions = await WalletTransaction.find({ editor: editor._id });
        const credit = transactions.filter((item) => item.type === 'credit').reduce((sum, item) => sum + item.amount, 0);
        const payout = transactions.filter((item) => item.type === 'payout').reduce((sum, item) => sum + item.amount, 0);
        const payouts = await Payout.find({ editor: editor._id }).sort({ createdAt: -1 });
        return { editor, balance: credit - payout, payouts };
    }));
    res.json(payments);
});

app.post('/api/admin/payouts', auth(['admin']), upload.single('screenshot'), async (req, res, next) => {
    const cleanupUploadedFile = async () => {
        if (!isVercel && req.file?.path) {
            await fs.promises.unlink(req.file.path).catch(() => undefined);
        }
    };
    try {
        const amount = req.body.amount !== undefined && req.body.amount !== '' ? Number(req.body.amount) : 0;
        const upiTransactionId = String(req.body.upiTransactionId || '').trim();
        if (!req.file || !req.body.editorId || amount <= 0) {
            await cleanupUploadedFile();
            return res.status(400).json({ message: 'Editor, amount and screenshot are required' });
        }
        if (!req.file.mimetype?.startsWith('image/')) {
            await cleanupUploadedFile();
            return res.status(400).json({ message: 'Invalid payment screenshot file type' });
        }
        if (!/^\d{12}$/.test(upiTransactionId)) {
            await cleanupUploadedFile();
            return res.status(400).json({ message: 'Invalid payment screenshot: a valid 12-digit UPI transaction ID is required' });
        }
        if (await Payout.findOne({ upiTransactionId })) {
            await cleanupUploadedFile();
            return res.status(409).json({ message: 'Invalid: this UPI transaction ID has already been used' });
        }
        const screenshotUrl = isVercel
            ? `data:${req.file.mimetype};base64,${req.file.buffer.toString('base64')}`
            : `/uploads/${req.file.filename}`;
        const payout = await Payout.create({ editor: req.body.editorId, amount, upiTransactionId, screenshotUrl });
        res.status(201).json(payout);
    } catch (error) {
        await cleanupUploadedFile();
        next(error);
    }
});

app.delete('/api/admin/payouts/:id/screenshot', auth(['admin']), async (req, res, next) => {
    try {
        const payout = await Payout.findById(req.params.id);
        if (!payout) return res.status(404).json({ message: 'Payout not found' });
        if (!payout.screenshotUrl) return res.status(404).json({ message: 'Payout screenshot not found' });
        if (payout.screenshotUrl.startsWith('data:')) {
            payout.screenshotUrl = null;
            await payout.save();
            return res.json(payout);
        }
        if (!payout.screenshotUrl.startsWith('/uploads/')) return res.status(400).json({ message: 'Invalid payout screenshot path' });

        const screenshotPath = path.resolve(uploadDir, path.basename(payout.screenshotUrl));
        if (path.dirname(screenshotPath) !== uploadDir) return res.status(400).json({ message: 'Invalid payout screenshot path' });
        try { await fs.promises.unlink(screenshotPath); }
        catch (error) { if (error.code !== 'ENOENT') throw error; }
        payout.screenshotUrl = null;
        await payout.save();
        res.json(payout);
    } catch (error) { next(error); }
});

app.post('/api/payouts/:id/received', auth(['editor']), async (req, res) => {
    const payout = await Payout.findOne({ _id: req.params.id, editor: req.user.id, status: 'pending' });
    if (!payout) return res.status(404).json({ message: 'Payout not found' });
    payout.status = 'received'; payout.receivedAt = new Date();
    await Promise.all([payout.save(), WalletTransaction.create({ editor: req.user.id, amount: payout.amount, type: 'payout' })]);
    res.json(payout);
});

const PROJECT_STATUSES = ['Open', 'In Progress', 'Submitted', 'Revision Requested', 'Admin Approved', 'Completed'];
const IST_OFFSET_MS = 330 * 60 * 1000;
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const getCurrentMonthKey = (date = new Date()) => {
    const shifted = new Date(date.getTime() + IST_OFFSET_MS);
    return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, '0')}`;
};

const parseMonthKey = (rawMonth) => {
    const fallback = getCurrentMonthKey();
    const cleaned = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(rawMonth || '').trim()) ? String(rawMonth).trim() : fallback;
    const [yStr, mStr] = cleaned.split('-');
    const year = Number(yStr);
    const month = Number(mStr);
    const startUtc = new Date(Date.UTC(year, month - 1, 1, 0, 0, 0) - IST_OFFSET_MS);
    const endUtc = new Date(Date.UTC(year, month, 1, 0, 0, 0) - IST_OFFSET_MS);
    return {
        monthKey: cleaned,
        year,
        month,
        startUtc,
        endUtc,
        monthLabel: `${MONTH_NAMES[month - 1]} ${year}`
    };
};

const emptyMonthlyData = (monthKey, monthLabel) => ({
    month: monthKey,
    monthLabel,
    statuses: Object.fromEntries(PROJECT_STATUSES.map((s) => [s, 0])),
    summary: {
        totalProjects: 0,
        givenByClient: 0,
        doneByEditor: 0,
        assignedByManager: 0,
        totalAmount: 0,
        clientPaymentsCount: 0,
        clientPaymentsTotal: 0
    },
    projects: []
});

const buildMonthSnapshotData = async (monthKey, scopeType, scopeId = null) => {
    const { startUtc, endUtc, monthLabel } = parseMonthKey(monthKey);
    const projectQuery = { createdAt: { $gte: startUtc, $lt: endUtc } };
    const paymentQuery = { status: 'Paid', createdAt: { $gte: startUtc, $lt: endUtc } };
    if (scopeType === 'client' && scopeId) {
        projectQuery.createdBy = scopeId;
        paymentQuery.client = scopeId;
    }

    const [monthProjects, monthPayments] = await Promise.all([
        Project.find(projectQuery)
            .populate('assignedEditor', 'name email')
            .populate('assignedManager', 'name email')
            .sort({ createdAt: -1 })
            .lean(),
        ClientPayment.find(paymentQuery).select('amount').lean()
    ]);

    const statuses = Object.fromEntries(PROJECT_STATUSES.map((s) => [s, 0]));
    for (const p of monthProjects) {
        if (statuses[p.status] !== undefined) statuses[p.status] += 1;
    }

    const doneByEditor = monthProjects.filter((p) => ['Submitted', 'Admin Approved', 'Completed'].includes(p.status)).length;
    const assignedByManager = monthProjects.filter((p) => Boolean(p.assignedManager || p.assignedEditor)).length;
    const totalAmount = monthProjects.reduce((sum, p) => sum + (p.amount || 0), 0);
    const clientPaymentsTotal = monthPayments.reduce((sum, pay) => sum + (pay.amount || 0), 0);

    return {
        monthKey,
        monthLabel,
        statuses,
        summary: {
            totalProjects: monthProjects.length,
            givenByClient: monthProjects.length,
            doneByEditor,
            assignedByManager,
            totalAmount,
            clientPaymentsCount: monthPayments.length,
            clientPaymentsTotal
        },
        projects: monthProjects.map((p) => ({
            projectId: p._id,
            name: p.name,
            clientName: p.clientName,
            managerName: p.assignedManager?.name || 'Unassigned',
            editorName: p.assignedEditor?.name || 'Not assigned',
            status: p.status,
            amount: p.amount || 0,
            createdAt: p.createdAt
        }))
    };
};

const getOrSyncMonthlyReport = async (rawMonth, scopeType, scopeId = null) => {
    const currentMonth = getCurrentMonthKey();
    const { monthKey, monthLabel } = parseMonthKey(rawMonth || currentMonth);
    const normalizedScopeId = scopeType === 'client' && scopeId ? scopeId : null;

    if (monthKey > currentMonth) {
        return {
            ...emptyMonthlyData(monthKey, monthLabel),
            currentMonth,
            isCurrentMonth: false,
            finalized: false
        };
    }

    if (monthKey < currentMonth) {
        const stored = await MonthlyStat.findOne({ monthKey, scopeType, scopeId: normalizedScopeId, finalized: true }).lean();
        if (stored) {
            return {
                month: stored.monthKey,
                currentMonth,
                monthLabel: stored.monthLabel,
                isCurrentMonth: false,
                finalized: true,
                statuses: stored.statuses,
                summary: stored.summary,
                projects: stored.projects || []
            };
        }
    }

    const computed = await buildMonthSnapshotData(monthKey, scopeType, normalizedScopeId);
    const finalized = monthKey < currentMonth;
    const saved = await MonthlyStat.findOneAndUpdate(
        { monthKey, scopeType, scopeId: normalizedScopeId },
        {
            $set: {
                monthLabel: computed.monthLabel,
                statuses: computed.statuses,
                summary: computed.summary,
                projects: computed.projects,
                finalized,
                archivedAt: finalized ? new Date() : null
            }
        },
        { upsert: true, new: true }
    ).lean();

    return {
        month: saved.monthKey,
        currentMonth,
        monthLabel: saved.monthLabel,
        isCurrentMonth: monthKey === currentMonth,
        finalized: Boolean(saved.finalized),
        statuses: saved.statuses,
        summary: saved.summary,
        projects: saved.projects || []
    };
};

const getAvailableMonths = async (scopeType, scopeId = null) => {
    const currentMonth = getCurrentMonthKey();
    const prevDate = new Date(parseMonthKey(currentMonth).startUtc.getTime() - 24 * 60 * 60 * 1000);
    const prevMonth = getCurrentMonthKey(prevDate);
    const normalizedScopeId = scopeType === 'client' && scopeId ? scopeId : null;

    const projectFilter = normalizedScopeId ? { createdBy: normalizedScopeId } : {};
    const [storedKeys, projectDates] = await Promise.all([
        MonthlyStat.distinct('monthKey', { scopeType, scopeId: normalizedScopeId }),
        Project.find(projectFilter).select('createdAt').lean()
    ]);

    const set = new Set([currentMonth, prevMonth, ...storedKeys]);
    for (const p of projectDates) {
        if (p.createdAt) set.add(getCurrentMonthKey(new Date(p.createdAt)));
    }
    return [...set].filter((k) => k <= currentMonth).sort((a, b) => b.localeCompare(a));
};

app.get('/api/dashboard/monthly', auth(['admin', 'project_manager', 'client']), async (req, res, next) => {
    try {
        const scopeType = req.user.role === 'client' ? 'client' : 'workspace';
        const scopeId = req.user.role === 'client' ? req.user.id : null;
        const [report, availableMonths] = await Promise.all([
            getOrSyncMonthlyReport(req.query.month, scopeType, scopeId),
            getAvailableMonths(scopeType, scopeId)
        ]);
        res.json({ ...report, availableMonths });
    } catch (error) { next(error); }
});

app.get('/api/editor/monthly-summary', auth(['editor']), async (req, res, next) => {
    try {
        const currentMonth = getCurrentMonthKey();
        const { monthKey, monthLabel, startUtc, endUtc } = parseMonthKey(req.query.month || currentMonth);
        const [editorUser, completedProjects, creditTxs] = await Promise.all([
            User.findById(req.user.id).select('ratePerVideo').lean(),
            Project.find({ assignedEditor: req.user.id, status: 'Completed' }).select('amount createdAt updatedAt clientReviewedAt').lean(),
            WalletTransaction.find({ editor: req.user.id, type: 'credit' }).select('project amount createdAt').lean()
        ]);

        const prevDate = new Date(parseMonthKey(currentMonth).startUtc.getTime() - 24 * 60 * 60 * 1000);
        const monthSet = new Set([currentMonth, getCurrentMonthKey(prevDate)]);
        for (const p of completedProjects) {
            const dt = p.clientReviewedAt || p.updatedAt || p.createdAt;
            if (dt) monthSet.add(getCurrentMonthKey(new Date(dt)));
        }
        for (const tx of creditTxs) {
            if (tx.createdAt) monthSet.add(getCurrentMonthKey(new Date(tx.createdAt)));
        }
        const availableMonths = [...monthSet].filter((k) => k <= currentMonth).sort((a, b) => b.localeCompare(a));

        const monthCompleted = completedProjects.filter((p) => {
            const dt = new Date(p.clientReviewedAt || p.updatedAt || p.createdAt);
            return dt >= startUtc && dt < endUtc;
        });
        const monthCredits = creditTxs.filter((tx) => {
            const dt = new Date(tx.createdAt);
            return dt >= startUtc && dt < endUtc;
        });

        const completedProjectIds = new Set(monthCompleted.map((p) => String(p._id)));
        const extraCreditTxs = monthCredits.filter((tx) => tx.project && !completedProjectIds.has(String(tx.project)));
        const videosDone = monthCompleted.length + extraCreditTxs.length;

        const ratePerVideo = Number(editorUser?.ratePerVideo || 0);
        const rateConfigured = ratePerVideo > 0;
        const payAmount = rateConfigured ? videosDone * ratePerVideo : 0;

        res.json({
            monthKey,
            currentMonth,
            monthLabel,
            isCurrentMonth: monthKey === currentMonth,
            availableMonths,
            videosDone,
            ratePerVideo,
            rateConfigured,
            payAmount
        });
    } catch (error) { next(error); }
});

app.get('/api/admin/dashboard', auth(['admin', 'project_manager']), async (req, res, next) => {
    try {
        const [report, editors, availableMonths] = await Promise.all([
            getOrSyncMonthlyReport(req.query.month, 'workspace', null),
            User.countDocuments({ role: 'editor' }),
            getAvailableMonths('workspace', null)
        ]);
        res.json({
            ...report,
            editors,
            availableMonths,
            clientPaymentsCount: report.summary?.clientPaymentsCount || 0,
            clientPaymentsTotal: report.summary?.clientPaymentsTotal || 0
        });
    } catch (error) { next(error); }
});

const getIstPeriodDates = (monthKey, startDay = 1, endDay = 25) => {
    const cleanMonth = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(monthKey || '')) ? monthKey : getCurrentMonthKey();
    const { year, month } = parseMonthKey(cleanMonth);
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const sDay = Math.max(1, Math.min(daysInMonth, Number(startDay) || 1));
    const eDay = Math.max(sDay, Math.min(daysInMonth, Number(endDay) || daysInMonth));
    const offsetMs = 330 * 60 * 1000;
    const periodStart = new Date(Date.UTC(year, month - 1, sDay, 0, 0, 0, 0) - offsetMs);
    const periodEnd = new Date(Date.UTC(year, month - 1, eDay, 23, 59, 59, 999) - offsetMs);
    return { monthKey: cleanMonth, periodStart, periodEnd, startDay: sDay, endDay: eDay };
};

const computeClientInvoiceDraft = async (clientDoc, opts = {}) => {
    const monthKey = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(opts.monthKey || '')) ? opts.monthKey : getCurrentMonthKey();
    const billingDay = Math.max(1, Math.min(28, Number(opts.billingDay ?? clientDoc.billingDay ?? 25) || 25));

    let periodStart;
    let periodEnd;
    if (opts.periodStart && opts.periodEnd) {
        periodStart = new Date(opts.periodStart);
        periodEnd = new Date(opts.periodEnd);
        if (Number.isNaN(periodStart.getTime()) || Number.isNaN(periodEnd.getTime())) {
            const fallback = getIstPeriodDates(monthKey, 1, billingDay);
            periodStart = fallback.periodStart;
            periodEnd = fallback.periodEnd;
        }
    } else {
        const range = getIstPeriodDates(monthKey, 1, billingDay);
        periodStart = range.periodStart;
        periodEnd = range.periodEnd;
    }

    const countMode = opts.countMode || clientDoc.billingCountMode || 'given';
    const baseFilter = { createdBy: clientDoc._id };
    let matchedProjects;
    if (countMode === 'given') {
        matchedProjects = await Project.find({
            ...baseFilter,
            createdAt: { $gte: periodStart, $lte: periodEnd }
        })
            .populate('assignedEditor', 'name email')
            .sort({ createdAt: 1 })
            .lean();
    } else {
        const eligibleStatuses = countMode === 'completed'
            ? ['Completed']
            : ['Submitted', 'Admin Approved', 'Completed'];
        matchedProjects = await Project.find({
            ...baseFilter,
            status: { $in: eligibleStatuses },
            $or: [
                { updatedAt: { $gte: periodStart, $lte: periodEnd } },
                { createdAt: { $gte: periodStart, $lte: periodEnd } }
            ]
        })
            .populate('assignedEditor', 'name email')
            .sort({ createdAt: 1 })
            .lean();
    }

    const autoCalculatedCount = matchedProjects.length;
    const overrideCount = opts.videoCount !== undefined && opts.videoCount !== '' && opts.videoCount !== null
        ? Number(opts.videoCount)
        : (countMode !== 'given' && clientDoc.manualVideoCount !== null && clientDoc.manualVideoCount !== undefined
            ? Number(clientDoc.manualVideoCount)
            : null);
    const videoCount = overrideCount !== null && Number.isFinite(overrideCount) && overrideCount >= 0
        ? Math.round(overrideCount)
        : autoCalculatedCount;

    const rawRate = opts.ratePerVideo !== undefined && opts.ratePerVideo !== '' && opts.ratePerVideo !== null
        ? Number(opts.ratePerVideo)
        : Number(clientDoc.ratePerVideo || 0);
    const ratePerVideo = Number.isFinite(rawRate) && rawRate >= 0 ? rawRate : 0;

    const rawTax = opts.taxPercent !== undefined && opts.taxPercent !== '' ? Number(opts.taxPercent) : 0;
    const taxPercent = Number.isFinite(rawTax) && rawTax >= 0 && rawTax <= 100 ? rawTax : 0;

    const projectSum = matchedProjects.reduce((sum, p) => sum + Number(p.amount || 0), 0);
    const useQuotedProjectSum = (countMode === 'given' && !(opts.ratePerVideo !== undefined && opts.ratePerVideo !== '' && Number(opts.ratePerVideo) > 0) && !(ratePerVideo > 0 && projectSum === 0)) || ratePerVideo <= 0;
    const subtotal = !useQuotedProjectSum
        ? Math.round(videoCount * ratePerVideo * 100) / 100
        : (overrideCount !== null && overrideCount !== autoCalculatedCount && autoCalculatedCount > 0
            ? Math.round((projectSum / autoCalculatedCount) * videoCount * 100) / 100
            : Math.round(projectSum * 100) / 100);
    const totalAmount = Math.round(subtotal * (1 + taxPercent / 100) * 100) / 100;

    const items = matchedProjects.map((p) => ({
        projectId: p._id,
        name: p.name,
        editorName: p.assignedEditor?.name || '',
        status: p.status,
        givenAt: p.createdAt,
        deliveredAt: p.updatedAt || p.createdAt,
        amount: !useQuotedProjectSum ? ratePerVideo : Number(p.amount || 0)
    }));

    return {
        client: clientDoc._id,
        clientName: clientDoc.name,
        clientEmail: clientDoc.email,
        monthKey,
        periodStart,
        periodEnd,
        billingDay,
        videoCount,
        autoCalculatedCount,
        ratePerVideo,
        taxPercent,
        subtotal,
        totalAmount,
        items
    };
};

const generateUniqueInvoiceNumber = async (monthKey) => {
    const prefix = `INV-${monthKey.replace('-', '')}-`;
    const count = await Invoice.countDocuments({ monthKey });
    for (let i = count + 1; i < count + 1000; i += 1) {
        const candidate = `${prefix}${String(i).padStart(3, '0')}`;
        const exists = await Invoice.exists({ invoiceNumber: candidate });
        if (!exists) return candidate;
    }
    return `${prefix}${Date.now()}`;
};

const uploadPdf = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: (isVercel ? 4 : 6) * 1024 * 1024 }
});

const sanitizeTemplateMeta = (tpl) => (tpl ? {
    _id: tpl._id,
    name: tpl.name,
    pageCount: tpl.pageCount || 1,
    detectedPlaceholders: tpl.detectedPlaceholders || [],
    customPlaceholders: tpl.customPlaceholders || [],
    updatedAt: tpl.updatedAt
} : null);

const deliverInvoiceEmail = async (invoice, baseUrl) => {
    const paymentsUrl = `${baseUrl || 'http://localhost:5173'}/#/payments`;
    const subject = `Invoice ${invoice.invoiceNumber} — ${invoice.clientName} (${invoice.videoCount} videos · ₹${invoice.totalAmount})`;
    const text = buildInvoiceEmailText(invoice, paymentsUrl);
    const html = buildInvoiceEmailHtml(invoice, paymentsUrl);
    try {
        const activeTpl = await InvoiceTemplate.findOne({ active: true }).sort({ updatedAt: -1 }).lean();
        const clientPhone = invoice.client?.phone || (await User.findById(invoice.client).select('phone').lean())?.phone || '';
        const pdfDraft = { ...(invoice.toObject ? invoice.toObject() : invoice), clientPhone };
        const filledBuffer = activeTpl?.pdfBase64
            ? await fillSamplePdfTemplate(Buffer.from(activeTpl.pdfBase64, 'base64'), pdfDraft, invoice.customValues || {})
            : await buildBefhueInvoicePdf(pdfDraft, invoice.customValues || {});

        const attachments = [{
            filename: `Invoice-${invoice.invoiceNumber}.pdf`,
            content: filledBuffer,
            contentType: 'application/pdf'
        }];
        invoice.templateUsed = true;

        await sendEmail(invoice.clientEmail, subject, text, html, attachments);
        invoice.status = invoice.status === 'Paid' ? 'Paid' : 'Sent';
        invoice.sentAt = new Date();
        invoice.emailError = '';
        await invoice.save();
        return { emailSent: true, emailError: '', templateUsed: true };
    } catch (err) {
        invoice.emailError = err?.message || 'Failed to send invoice email';
        await invoice.save();
        return { emailSent: false, emailError: invoice.emailError, templateUsed: Boolean(invoice.templateUsed) };
    }
};

const runAutoMonthlyInvoices = async ({ monthKey: overrideMonth, day: overrideDay, baseUrl, triggeredById = null } = {}) => {
    const nowIst = new Date(Date.now() + 330 * 60 * 1000);
    const monthKey = overrideMonth || nowIst.toISOString().slice(0, 7);
    const targetDay = Number(overrideDay || nowIst.getUTCDate());

    const dueClients = await User.find({
        role: 'client',
        active: true,
        autoSendInvoice: true,
        billingDay: targetDay
    }).lean();

    const results = [];
    for (const clientDoc of dueClients) {
        const alreadySent = await Invoice.exists({
            client: clientDoc._id,
            monthKey,
            billingDay: targetDay,
            autoGenerated: true
        });
        if (alreadySent) {
            results.push({ clientId: clientDoc._id, clientName: clientDoc.name, skipped: 'Already auto-invoiced for this period' });
            continue;
        }
        const draft = await computeClientInvoiceDraft(clientDoc, { monthKey, billingDay: targetDay });
        if (draft.videoCount <= 0 && draft.totalAmount <= 0) {
            results.push({ clientId: clientDoc._id, clientName: clientDoc.name, skipped: '0 videos and ₹0 total for this period' });
            continue;
        }
        const invoiceNumber = await generateUniqueInvoiceNumber(monthKey);
        const invoice = await Invoice.create({
            ...draft,
            invoiceNumber,
            notes: `Auto-generated monthly invoice for ${monthKey} (up to day ${targetDay}).`,
            status: 'Draft',
            autoGenerated: true,
            createdBy: triggeredById
        });
        const delivery = await deliverInvoiceEmail(invoice, baseUrl);
        results.push({
            clientId: clientDoc._id,
            clientName: clientDoc.name,
            invoiceId: invoice._id,
            invoiceNumber: invoice.invoiceNumber,
            videoCount: invoice.videoCount,
            totalAmount: invoice.totalAmount,
            ...delivery
        });
    }
    return { monthKey, billingDay: targetDay, processed: dueClients.length, results };
};

app.get('/api/pm/invoices', auth(['project_manager', 'admin']), async (req, res) => {
    const [invoices, clients] = await Promise.all([
        Invoice.find({})
            .populate('client', 'name email phone billingDay ratePerVideo manualVideoCount autoSendInvoice billingCountMode')
            .sort({ createdAt: -1 }),
        User.find({ role: 'client' })
            .select('name email phone active billingDay ratePerVideo manualVideoCount autoSendInvoice billingCountMode monthlyVideoTarget')
            .sort({ name: 1 })
            .lean()
    ]);
    res.json({ invoices, clients });
});

app.patch('/api/pm/clients/:id/billing', auth(['project_manager', 'admin']), async (req, res, next) => {
    try {
        const client = await User.findOne({ _id: req.params.id, role: 'client' });
        if (!client) return res.status(404).json({ message: 'Client not found' });

        if ('billingDay' in req.body) {
            const bd = Number(req.body.billingDay);
            if (!Number.isInteger(bd) || bd < 1 || bd > 28) {
                return res.status(400).json({ message: 'Billing day must be between 1 and 28' });
            }
            client.billingDay = bd;
        }
        if ('ratePerVideo' in req.body) {
            const rate = Number(req.body.ratePerVideo || 0);
            if (!Number.isFinite(rate) || rate < 0) {
                return res.status(400).json({ message: 'Rate per video must be 0 or greater' });
            }
            client.ratePerVideo = rate;
        }
        if ('manualVideoCount' in req.body) {
            const rawManual = req.body.manualVideoCount;
            if (rawManual === '' || rawManual === null || rawManual === undefined) {
                client.manualVideoCount = null;
            } else {
                const count = Number(rawManual);
                if (!Number.isFinite(count) || count < 0) {
                    return res.status(400).json({ message: 'Manual video count must be 0 or greater' });
                }
                client.manualVideoCount = Math.round(count);
            }
        }
        if ('autoSendInvoice' in req.body) {
            client.autoSendInvoice = Boolean(req.body.autoSendInvoice);
        }
        if (['given', 'completed', 'delivered'].includes(req.body.billingCountMode)) {
            client.billingCountMode = req.body.billingCountMode;
        }
        await client.save();
        res.json(await User.findById(client._id).select('name email phone active billingDay ratePerVideo manualVideoCount autoSendInvoice billingCountMode monthlyVideoTarget'));
    } catch (error) { next(error); }
});

app.post('/api/pm/invoices/preview', auth(['project_manager', 'admin']), async (req, res, next) => {
    try {
        const { clientId, monthKey, billingDay, periodStart, periodEnd, videoCount, ratePerVideo, taxPercent, countMode } = req.body;
        if (!mongoose.isValidObjectId(clientId)) {
            return res.status(400).json({ message: 'Select a valid client' });
        }
        const clientDoc = await User.findOne({ _id: clientId, role: 'client' }).lean();
        if (!clientDoc) return res.status(404).json({ message: 'Client not found' });
        const draft = await computeClientInvoiceDraft(clientDoc, {
            monthKey,
            billingDay,
            periodStart,
            periodEnd,
            videoCount,
            ratePerVideo,
            taxPercent,
            countMode
        });
        res.json(draft);
    } catch (error) { next(error); }
});

app.get('/api/pm/invoice-template', auth(['project_manager', 'admin']), async (_req, res) => {
    const tpl = await InvoiceTemplate.findOne({ active: true })
        .select('name pageCount detectedPlaceholders customPlaceholders updatedAt')
        .sort({ updatedAt: -1 })
        .lean();
    res.json({ template: sanitizeTemplateMeta(tpl) });
});

app.post('/api/pm/invoice-template', auth(['project_manager', 'admin']), uploadPdf.single('samplePdf'), async (req, res, next) => {
    try {
        if (!req.file?.buffer) {
            return res.status(400).json({ message: 'Please select a PDF file to upload' });
        }
        const isPdfHeader = req.file.buffer.subarray(0, 5).toString('ascii') === '%PDF-';
        if (!isPdfHeader && !String(req.file.mimetype || '').includes('pdf')) {
            return res.status(400).json({ message: 'Only PDF files are supported for sample invoice upload' });
        }

        const { pageCount, detectedPlaceholders } = await extractPdfPlaceholders(req.file.buffer);
        const customPlaceholders = detectedPlaceholders.filter((label) => !isKnownInvoiceKey(label));

        await InvoiceTemplate.updateMany({ active: true }, { active: false });
        const created = await InvoiceTemplate.create({
            name: req.file.originalname || 'sample-invoice.pdf',
            mimeType: 'application/pdf',
            pdfBase64: req.file.buffer.toString('base64'),
            pageCount,
            detectedPlaceholders,
            customPlaceholders,
            active: true,
            uploadedBy: req.user.id
        });
        res.status(201).json({ template: sanitizeTemplateMeta(created) });
    } catch (error) { next(error); }
});

app.delete('/api/pm/invoice-template', auth(['project_manager', 'admin']), async (_req, res) => {
    await InvoiceTemplate.updateMany({ active: true }, { active: false });
    res.json({ removed: true });
});

app.post('/api/pm/invoices/preview-pdf', auth(['project_manager', 'admin']), async (req, res, next) => {
    try {
        const activeTpl = await InvoiceTemplate.findOne({ active: true }).sort({ updatedAt: -1 }).lean();
        const { clientId, monthKey, billingDay, periodStart, periodEnd, videoCount, ratePerVideo, taxPercent, countMode, invoiceNumber, notes, customValues } = req.body;
        if (!mongoose.isValidObjectId(clientId)) {
            return res.status(400).json({ message: 'Select a valid client' });
        }
        const clientDoc = await User.findOne({ _id: clientId, role: 'client' }).lean();
        if (!clientDoc) return res.status(404).json({ message: 'Client not found' });

        const draft = await computeClientInvoiceDraft(clientDoc, {
            monthKey,
            billingDay,
            periodStart,
            periodEnd,
            videoCount,
            ratePerVideo,
            taxPercent,
            countMode
        });
        const fullDraft = {
            ...draft,
            clientPhone: clientDoc.phone || '',
            invoiceNumber: String(invoiceNumber || '').trim() || `INV-${draft.monthKey.replace('-', '')}-PREVIEW`,
            notes: String(notes || '').trim()
        };
        const safeCustom = customValues && typeof customValues === 'object' ? customValues : {};
        const filled = activeTpl?.pdfBase64
            ? await fillSamplePdfTemplate(Buffer.from(activeTpl.pdfBase64, 'base64'), fullDraft, safeCustom)
            : await buildBefhueInvoicePdf(fullDraft, safeCustom);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', 'inline; filename="invoice-preview.pdf"');
        res.send(filled);
    } catch (error) { next(error); }
});

app.get('/api/pm/invoices/:id/pdf', auth(['project_manager', 'admin']), async (req, res, next) => {
    try {
        const invoice = await Invoice.findById(req.params.id).populate('client', 'phone').lean();
        if (!invoice) return res.status(404).json({ message: 'Invoice not found' });
        const activeTpl = await InvoiceTemplate.findOne({ active: true }).sort({ updatedAt: -1 }).lean();
        const fullDraft = { ...invoice, clientPhone: invoice.client?.phone || '' };
        const filled = activeTpl?.pdfBase64
            ? await fillSamplePdfTemplate(Buffer.from(activeTpl.pdfBase64, 'base64'), fullDraft, invoice.customValues || {})
            : await buildBefhueInvoicePdf(fullDraft, invoice.customValues || {});
        const safeName = String(invoice.invoiceNumber || 'invoice').replace(/[^a-zA-Z0-9_-]/g, '');
        const disposition = req.query.download === '1' ? 'attachment' : 'inline';
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `${disposition}; filename="Invoice-${safeName}.pdf"`);
        res.send(filled);
    } catch (error) { next(error); }
});

app.post('/api/pm/invoices', auth(['project_manager', 'admin']), async (req, res, next) => {
    try {
        const { clientId, monthKey, billingDay, periodStart, periodEnd, videoCount, ratePerVideo, taxPercent, notes, countMode, sendEmailNow, customValues } = req.body;
        if (!mongoose.isValidObjectId(clientId)) {
            return res.status(400).json({ message: 'Select a valid client' });
        }
        const clientDoc = await User.findOne({ _id: clientId, role: 'client' }).lean();
        if (!clientDoc) return res.status(404).json({ message: 'Client not found' });

        const draft = await computeClientInvoiceDraft(clientDoc, {
            monthKey,
            billingDay,
            periodStart,
            periodEnd,
            videoCount,
            ratePerVideo,
            taxPercent,
            countMode
        });
        const invoiceNumber = String(req.body.invoiceNumber || '').trim() || await generateUniqueInvoiceNumber(draft.monthKey);
        if (await Invoice.exists({ invoiceNumber })) {
            return res.status(409).json({ message: `Invoice number ${invoiceNumber} already exists` });
        }

        const invoice = await Invoice.create({
            ...draft,
            invoiceNumber,
            notes: String(notes || '').trim(),
            customValues: customValues && typeof customValues === 'object' ? customValues : {},
            status: 'Draft',
            autoGenerated: false,
            createdBy: req.user.id
        });

        let emailResult = { emailSent: false, emailError: '' };
        if (sendEmailNow !== false) {
            emailResult = await deliverInvoiceEmail(invoice, getPublicBaseUrl(req));
        }
        const populated = await Invoice.findById(invoice._id).populate('client', 'name email phone');
        res.status(201).json({ invoice: populated, ...emailResult });
    } catch (error) { next(error); }
});

app.post('/api/pm/invoices/:id/send', auth(['project_manager', 'admin']), async (req, res, next) => {
    try {
        const invoice = await Invoice.findById(req.params.id);
        if (!invoice) return res.status(404).json({ message: 'Invoice not found' });
        const emailResult = await deliverInvoiceEmail(invoice, getPublicBaseUrl(req));
        const populated = await Invoice.findById(invoice._id).populate('client', 'name email phone');
        res.json({ invoice: populated, ...emailResult });
    } catch (error) { next(error); }
});

app.patch('/api/pm/invoices/:id/status', auth(['project_manager', 'admin']), async (req, res) => {
    const nextStatus = ['Draft', 'Sent', 'Paid'].includes(req.body.status) ? req.body.status : null;
    if (!nextStatus) return res.status(400).json({ message: 'Status must be Draft, Sent, or Paid' });
    const updated = await Invoice.findByIdAndUpdate(req.params.id, { status: nextStatus }, { new: true })
        .populate('client', 'name email phone');
    if (!updated) return res.status(404).json({ message: 'Invoice not found' });
    res.json(updated);
});

app.post('/api/pm/invoices/run-auto', auth(['project_manager', 'admin']), async (req, res, next) => {
    try {
        const summary = await runAutoMonthlyInvoices({
            monthKey: req.body.monthKey,
            day: req.body.day,
            baseUrl: getPublicBaseUrl(req),
            triggeredById: req.user.id
        });
        res.json(summary);
    } catch (error) { next(error); }
});

app.get('/api/cron/monthly-invoices', async (req, res, next) => {
    try {
        const secret = process.env.CRON_SECRET;
        if (secret && req.headers.authorization !== `Bearer ${secret}`) {
            return res.status(401).json({ message: 'Unauthorized cron trigger' });
        }
        const summary = await runAutoMonthlyInvoices({ baseUrl: getPublicBaseUrl(req) });
        res.json(summary);
    } catch (error) { next(error); }
});

if (!isVercel) {
    // Archive finished month and initialize new month's zeroed stats at 00:05 IST on the 1st of every month
    cron.schedule('5 0 1 * *', async () => {
        try {
            const currentMonth = getCurrentMonthKey();
            const prevDay = new Date(parseMonthKey(currentMonth).startUtc.getTime() - 24 * 60 * 60 * 1000);
            const finishedMonth = getCurrentMonthKey(prevDay);
            await getOrSyncMonthlyReport(finishedMonth, 'workspace', null);
            await getOrSyncMonthlyReport(currentMonth, 'workspace', null);
            const clients = await User.find({ role: 'client', active: true }).select('_id').lean();
            for (const c of clients) {
                await getOrSyncMonthlyReport(finishedMonth, 'client', c._id);
                await getOrSyncMonthlyReport(currentMonth, 'client', c._id);
            }
        } catch (err) {
            console.error('Monthly rollover cron error:', err.message);
        }
    }, { timezone: 'Asia/Kolkata' });

    cron.schedule('0 9 1 * *', async () => {
        try {
            const editors = await User.find({ role: 'editor', active: true });
            for (const editor of editors) {
                const start = new Date(); start.setMonth(start.getMonth() - 1, 1); start.setHours(0, 0, 0, 0);
                const end = new Date(start); end.setMonth(end.getMonth() + 1);
                const projects = await Project.find({ assignedEditor: editor._id, status: 'Completed', updatedAt: { $gte: start, $lt: end } });
                const total = projects.reduce((sum, project) => sum + project.amount, 0);
                await sendEmail(editor.email, 'Your monthly pay slip', `Pay slip: ${projects.length} completed projects, total earned ₹${total}.`);
            }
        } catch (err) {
            console.error('Cron error:', err.message);
        }
    });

    // Daily at 09:00 IST: auto-generate and email monthly client invoices for clients whose billingDay === today (default 25th)
    cron.schedule('0 9 * * *', async () => {
        try {
            const summary = await runAutoMonthlyInvoices({
                baseUrl: process.env.CLIENT_URL || 'http://localhost:5173'
            });
            if (summary.processed > 0) {
                console.log('Auto monthly invoice run:', JSON.stringify(summary));
            }
        } catch (err) {
            console.error('Auto monthly invoice cron error:', err.message);
        }
    }, { timezone: 'Asia/Kolkata' });
}

app.post('/api/auth/editor/signup', async (req, res) => {
    res.status(403).json({ message: 'Public signup is disabled. Ask an existing admin to create your account.' });
});

app.post('/api/auth/editor/otp/request', async (req, res, next) => {
    try {
        if (!mailTransport()) return res.status(503).json({ message: 'Email OTP is not configured. Set SMTP_HOST, SMTP_USER and SMTP_PASS.' });
        const normalizedEmail = req.body.email?.toLowerCase().trim();
        const purpose = req.body.purpose === 'signup' ? 'signup' : 'login';
        if (purpose === 'signup') {
            return res.status(403).json({ message: 'Public signup is disabled. Ask an existing admin to create your account.' });
        }
        const otp = generateOtp();

        const user = await User.findOne({ email: normalizedEmail, role: 'editor', active: true });
        if (!user) return res.status(404).json({ message: 'No active editor account found for this email' });
        if (!user.emailVerified) return res.status(403).json({ message: 'Verify your email first' });
        user.otpHash = hashOtp(otp);
        user.otpExpires = new Date(Date.now() + 10 * 60 * 1000);
        user.otpPurpose = 'login';
        await user.save();
        await sendEmail(normalizedEmail, 'Your befhue. login code', `Your login code is ${otp}. It expires in 10 minutes.`);
        res.json({ message: 'A 6-digit login code was sent to your email.' });
    } catch (error) { next(error); }
});

app.post('/api/auth/editor/otp/verify', async (req, res, next) => {
    try {
        const normalizedEmail = req.body.email?.toLowerCase().trim();
        const { otp, purpose = 'login' } = req.body;
        const cleanOtp = String(otp || '').trim();

        if (purpose === 'signup') {
            return res.status(403).json({ message: 'Public signup is disabled. Ask an existing admin to create your account.' });
        }

        const user = await User.findOne({ email: normalizedEmail, role: 'editor', active: true });
        if (!user || !user.otpHash || !user.otpExpires) return res.status(400).json({ message: 'Request a new OTP first' });
        if (user.otpExpires < new Date()) return res.status(400).json({ message: 'OTP has expired. Request a new one.' });
        if (user.otpPurpose !== purpose) return res.status(400).json({ message: 'Invalid OTP purpose' });
        if (hashOtp(cleanOtp) !== user.otpHash) return res.status(400).json({ message: 'Invalid OTP' });

        user.otpHash = undefined;
        user.otpExpires = undefined;
        user.otpPurpose = undefined;
        await user.save();

        const token = jwt.sign({ id: user._id, role: user.role, name: user.name }, process.env.JWT_SECRET || 'dev-secret', { expiresIn: '7d' });
        res.json({ token, user: formatAuthUser(user, user.role) });
    } catch (error) { next(error); }
});

app.get('/api/chat/peers', auth(['client', 'editor']), async (req, res) => {
    if (req.user.role === 'client') {
        const me = await User.findById(req.user.id).populate('assignedEditors', 'name email role roleType active').lean();
        const projectEditors = await Project.find({ createdBy: req.user.id, assignedEditor: { $ne: null } })
            .populate('assignedEditor', 'name email role roleType active')
            .lean();
        const map = new Map();
        for (const ed of (me?.assignedEditors || [])) {
            if (ed?._id) map.set(String(ed._id), ed);
        }
        for (const p of projectEditors) {
            if (p.assignedEditor?._id) map.set(String(p.assignedEditor._id), p.assignedEditor);
        }
        return res.json([...map.values()]);
    }
    const clientsByAssignment = await User.find({ role: 'client', assignedEditors: req.user.id }).select('name email role phone active').lean();
    const projectClients = await Project.find({ assignedEditor: req.user.id })
        .populate('createdBy', 'name email role phone active')
        .lean();
    const map = new Map();
    for (const c of clientsByAssignment) {
        map.set(String(c._id), c);
    }
    for (const p of projectClients) {
        if (p.createdBy?._id && p.createdBy.role === 'client') {
            map.set(String(p.createdBy._id), p.createdBy);
        }
    }
    res.json([...map.values()]);
});

const verifyDirectChatAllowed = async (meUser, peerId) => {
    if (!mongoose.isValidObjectId(peerId)) return null;
    const peer = await User.findById(peerId).select('name email role roleType assignedEditors').lean();
    if (!peer) return null;
    if (meUser.role === 'client' && peer.role === 'editor') {
        const clientDoc = await User.findById(meUser.id).select('assignedEditors').lean();
        const assigned = clientDoc?.assignedEditors?.some((id) => String(id) === String(peer._id));
        const hasProject = await Project.exists({ createdBy: meUser.id, assignedEditor: peer._id });
        return (assigned || hasProject) ? peer : null;
    }
    if (meUser.role === 'editor' && peer.role === 'client') {
        const assigned = peer.assignedEditors?.some((id) => String(id) === String(meUser.id));
        const hasProject = await Project.exists({ createdBy: peer._id, assignedEditor: meUser.id });
        return (assigned || hasProject) ? peer : null;
    }
    return null;
};

app.get('/api/chat/direct/:peerId', auth(['client', 'editor']), async (req, res) => {
    const peer = await verifyDirectChatAllowed(req.user, req.params.peerId);
    if (!peer) return res.status(403).json({ message: 'You can only message assigned clients or editors' });
    const participantsKey = [String(req.user.id), String(peer._id)].sort().join('_');
    const messages = await DirectMessage.find({ participantsKey }).populate('sender', 'name role').sort({ createdAt: 1 });
    res.json({ peer, messages });
});

app.post('/api/chat/direct/:peerId', auth(['client', 'editor']), upload.single('voiceNote'), async (req, res) => {
    const peer = await verifyDirectChatAllowed(req.user, req.params.peerId);
    if (!peer) return res.status(403).json({ message: 'You can only message assigned clients or editors' });
    const text = String(req.body.text || '').trim();
    if (!text && !req.file) {
        return res.status(400).json({ message: 'Type a message or record a voice note' });
    }
    const voiceNoteUrl = serializeUploadedMedia(req.file);
    const participantsKey = [String(req.user.id), String(peer._id)].sort().join('_');
    const msg = await DirectMessage.create({
        participantsKey,
        sender: req.user.id,
        recipient: peer._id,
        senderRole: req.user.role,
        text,
        voiceNoteUrl
    });
    res.status(201).json(await DirectMessage.findById(msg._id).populate('sender', 'name role'));
});

app.get('/api/projects/:id/messages', auth(VALID_ROLES), async (req, res) => {
    const project = await Project.findById(req.params.id).select('assignedEditor createdBy');
    if (!project) return res.status(404).json({ message: 'Project not found' });
    if (req.user.role === 'editor' && String(project.assignedEditor) !== String(req.user.id)) {
        return res.status(403).json({ message: 'Access denied' });
    }
    if (req.user.role === 'client' && String(project.createdBy) !== String(req.user.id)) {
        return res.status(403).json({ message: 'Access denied' });
    }
    const messages = await ProjectMessage.find({ project: project._id }).populate('sender', 'name role').sort({ createdAt: 1 });
    res.json(messages);
});

app.post('/api/projects/:id/messages', auth(VALID_ROLES), upload.single('voiceNote'), async (req, res) => {
    const project = await Project.findById(req.params.id).select('assignedEditor createdBy name');
    if (!project) return res.status(404).json({ message: 'Project not found' });
    if (!project.assignedEditor) return res.status(400).json({ message: 'An editor must accept this project before private chat starts' });
    if (req.user.role === 'editor' && String(project.assignedEditor) !== String(req.user.id)) {
        return res.status(403).json({ message: 'Access denied' });
    }
    if (req.user.role === 'client' && String(project.createdBy) !== String(req.user.id)) {
        return res.status(403).json({ message: 'Access denied' });
    }
    const text = String(req.body.text || '').trim();
    if (!text && !req.file) {
        return res.status(400).json({ message: 'Type a message or record a voice note' });
    }
    const voiceNoteUrl = req.file
        ? (isVercel ? `data:${req.file.mimetype};base64,${req.file.buffer.toString('base64')}` : `/uploads/${req.file.filename}`)
        : null;
    const message = await ProjectMessage.create({
        project: project._id,
        sender: req.user.id,
        senderRole: req.user.role,
        text,
        voiceNoteUrl
    });
    res.status(201).json(await ProjectMessage.findById(message._id).populate('sender', 'name role'));
});

app.get('/api/notifications', auth(VALID_ROLES), async (req, res) => {
    const query = { recipient: req.user.id, recipientRole: req.user.role };
    const [notifications, unreadCount] = await Promise.all([
        AppNotification.find(query).sort({ createdAt: -1 }).limit(30).lean(),
        AppNotification.countDocuments({ ...query, read: false })
    ]);
    res.json({ notifications, unreadCount });
});

app.post('/api/notifications/read-all', auth(VALID_ROLES), async (req, res) => {
    await AppNotification.updateMany(
        { recipient: req.user.id, recipientRole: req.user.role, read: false },
        { read: true }
    );
    res.json({ ok: true });
});

app.delete('/api/projects/:id', auth(['admin', 'project_manager']), async (req, res) => {
    const project = await Project.findByIdAndDelete(req.params.id);
    if (!project) return res.status(404).json({ message: 'Project not found' });
    await Promise.all([
        Submission.deleteMany({ project: req.params.id }),
        ProjectMessage.deleteMany({ project: req.params.id })
    ]);
    res.json({ message: 'Project deleted' });
});

app.use((error, req, res, next) => {
    console.error(error);
    res.status(error.status || 500).json({ message: error.message || 'Server error' });
});

const port = process.env.PORT || 5000;
let mongoServer = null;
let readyPromise = null;
let listenersRegistered = false;

if (!listenersRegistered) {
    listenersRegistered = true;
    mongoose.connection.on('error', (err) => {
        console.error('MongoDB connection error:', err?.message || err);
        readyPromise = null;
    });
    mongoose.connection.on('disconnected', () => {
        readyPromise = null;
    });
}

async function initializeServer() {
    if (mongoose.connection.readyState !== 1) {
        if (isVercel && !process.env.MONGODB_URI) {
            throw new Error('MONGODB_URI is not configured in Vercel Environment Variables');
        }
        try {
            await mongoose.connect(process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/frameflow', { serverSelectionTimeoutMS: 10000, family: 4 });
            console.log('Connected to MongoDB');
        } catch (error) {
            if (isVercel) throw error;
            const memoryPkg = 'mongodb-memory-server';
            const { MongoMemoryServer } = await import(memoryPkg);
            mongoServer = await MongoMemoryServer.create();
            await mongoose.connect(mongoServer.getUri('frameflow'), { serverSelectionTimeoutMS: 5000 });
            console.log('Connected to embedded MongoDB (temporary local database)');
        }
    }

    const adminEmail = 'aswineswaran35@gmail.com';
    let admin = await User.findOne({ email: adminEmail });
    if (admin && admin.name !== 'Aswin') {
        admin.name = 'Aswin';
        await admin.save();
    }
    if (!admin) {
        await User.create({
            name: 'Aswin',
            email: adminEmail,
            password: await bcrypt.hash('Aswin@2005', 10),
            role: 'admin',
            phone: '919000000001'
        });
    }
}

function ensureReady() {
    if (mongoose.connection.readyState === 1) return Promise.resolve();
    if (!readyPromise) {
        readyPromise = initializeServer().catch((error) => {
            readyPromise = null;
            throw error;
        });
    }
    return readyPromise;
}

if (!isVercel) {
    process.on('unhandledRejection', (err) => console.error('Unhandled rejection:', err));
    try {
        await ensureReady();
    } catch (error) {
        console.error('Startup DB init warning:', error.message);
    }
    app.listen(port, () => console.log(`befhue. API listening on port ${port}`));

    process.on('SIGINT', async () => {
        await mongoose.disconnect();
        if (mongoServer) await mongoServer.stop();
        process.exit(0);
    });
}

export default app;
