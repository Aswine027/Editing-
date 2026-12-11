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
import { User, PendingSignup, Project, Submission, WalletTransaction, Payout, ProjectMessage, UserInvite } from './models.js';
import { sendEmail, sendWhatsApp, mailTransport, buildWelcomeEmail, buildNewProjectEmail, buildBrandedEmail } from './notifications.js';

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

app.post('/api/auth/login', async (req, res, next) => {
    try {
        const { email, role } = req.body;
        const normalizedEmail = email?.toLowerCase().trim();
        if (!normalizedEmail) return res.status(400).json({ message: 'Email address is required' });
        const user = await User.findOne({ email: normalizedEmail, active: true });
        if (!user) return res.status(404).json({ message: 'No active account found for this email' });
        if (role && ['admin', 'editor'].includes(role) && user.role !== role) return res.status(403).json({ message: `This account is not an ${role}` });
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
        const role = req.body.role;
        const user = await User.findOne({ email: normalizedEmail, active: true });
        if (!user) return res.status(404).json({ message: 'No active account found for this email' });
        if (role && ['admin', 'editor'].includes(role) && user.role !== role) return res.status(403).json({ message: `This account is not an ${role}` });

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
        const { otp, role } = req.body;
        const cleanOtp = String(otp || '').trim();
        const user = await User.findOne({ email: normalizedEmail, active: true });
        if (!user || !user.otpHash || !user.otpExpires) return res.status(400).json({ message: 'Request a new login OTP first' });
        if (role && ['admin', 'editor'].includes(role) && user.role !== role) return res.status(403).json({ message: `This account is not an ${role}` });
        if (user.otpPurpose !== 'login') return res.status(400).json({ message: 'Invalid OTP purpose' });
        if (user.otpExpires < new Date()) return res.status(400).json({ message: 'OTP has expired. Request a new one.' });
        if (hashOtp(cleanOtp) !== user.otpHash) return res.status(400).json({ message: 'Invalid OTP' });

        user.otpHash = undefined;
        user.otpExpires = undefined;
        user.otpPurpose = undefined;
        await user.save();

        const token = jwt.sign({ id: user._id, role: user.role, name: user.name }, process.env.JWT_SECRET || 'dev-secret', { expiresIn: '7d' });
        res.json({ token, user: { id: user._id, name: user.name, email: user.email, role: user.role } });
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
        if (role && ['admin', 'editor'].includes(role) && user.role !== role) {
            return res.status(403).json({ message: `This account is not an ${role}` });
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
    const user = await User.findById(req.user.id).select('-password');
    if (!user) return res.status(401).json({ message: 'Session expired. Please sign in again.' });
    res.json(user);
});

app.patch('/api/me', auth(['admin', 'client', 'editor']), async (req, res, next) => {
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
        const user = await User.findByIdAndUpdate(req.user.id, updates, { new: true, runValidators: true }).select('-password');
        if (!user) return res.status(404).json({ message: 'Account not found' });
        res.json(user);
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

    const roleType = role === 'editor' && req.body.roleType === 'Designer' ? 'Designer' : 'Editor';
    const passwordToHash = rawPassword || crypto.randomBytes(24).toString('hex');
    const created = await User.create({
        name,
        email,
        phone: phone || undefined,
        role,
        roleType,
        password: await bcrypt.hash(passwordToHash, 10),
        active: true,
        emailVerified: true
    });

    const baseUrl = getPublicBaseUrl(req);
    const loginUrl = `${baseUrl}/#/?email=${encodeURIComponent(email)}&role=${role}`;
    const roleLabel = role === 'admin' ? 'Admin' : roleType;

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

    const userDoc = await User.findById(created._id).select('-password').lean();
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
    const updated = await User.findOneAndUpdate(
        { _id: req.params.id, role: 'admin' },
        { active: Boolean(req.body.active) },
        { new: true }
    ).select('-password');
    if (!updated) return res.status(404).json({ message: 'Admin not found' });
    res.json(updated);
});

app.post('/api/admin/editors', auth(['admin']), async (req, res, next) => {
    try {
        await createManagedUser(req, res, 'editor');
    } catch (error) { next(error); }
});

app.get('/api/admin/invites', auth(['admin']), async (req, res) => {
    const invites = await UserInvite.find({ usedAt: null, expiresAt: { $gt: new Date() } })
        .select('-tokenHash')
        .populate('invitedBy', 'name email')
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
        const role = req.body.role === 'admin' ? 'admin' : req.body.role === 'editor' ? 'editor' : null;
        if (!role || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            return res.status(400).json({ message: 'Valid email address and role (admin or editor) are required' });
        }
        if (await User.findOne({ email })) {
            return res.status(409).json({ message: 'An account with this email already exists' });
        }

        const rawToken = crypto.randomBytes(24).toString('hex');
        const tokenHash = hashOtp(rawToken);
        const roleType = role === 'editor' && req.body.roleType === 'Designer' ? 'Designer' : 'Editor';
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
                const roleLabel = role === 'admin' ? 'Admin' : roleType;
                const greeting = name ? `Welcome to befhue., ${name}!` : 'Welcome to befhue.!';
                const text = `${greeting}\n\nYou have been invited by ${inviterName} to join the befhue. workspace as ${role === 'admin' ? 'an Admin' : `a ${roleLabel}`}.\n\nOpen your invite link below to activate your account and sign in (valid for 7 days):\n${inviteUrl}\n\nAfter setup, you can sign in anytime using this email (${email}) with Email OTP.`;
                const html = buildWelcomeEmail({
                    title: 'WORKSPACE INVITATION',
                    greeting,
                    message: `You have been invited by ${inviterName} to join befhue. as ${role === 'admin' ? 'an Admin' : `a ${roleLabel}`}. Click the button below to activate your account and enter the workspace.`,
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
            password: await bcrypt.hash(passwordToHash, 10),
            active: true,
            emailVerified: true
        });

        invite.usedAt = new Date();
        await invite.save();
        await UserInvite.deleteMany({ email: invite.email, _id: { $ne: invite._id }, usedAt: null });

        const token = jwt.sign({ id: user._id, role: user.role, name: user.name }, process.env.JWT_SECRET || 'dev-secret', { expiresIn: '7d' });
        res.status(201).json({ token, user: { id: user._id, name: user.name, email: user.email, role: user.role } });
    } catch (error) { next(error); }
});

app.get('/api/admin/editors', auth(['admin']), async (req, res) => {
    res.json(await User.find({ role: 'editor' }).select('-password').sort({ name: 1 }));
});

app.patch('/api/admin/editors/:id', auth(['admin']), async (req, res) => {
    const { active } = req.body;
    res.json(await User.findByIdAndUpdate(req.params.id, { active }, { new: true }).select('-password'));
});

app.get('/api/projects', auth(['admin', 'editor', 'client']), async (req, res) => {
    let query = {};
    if (req.user.role === 'editor') query = { $or: [{ status: 'Open' }, { assignedEditor: req.user.id }] };
    if (req.user.role === 'client') query = { createdBy: req.user.id };
    const projects = await Project.find(query).populate('assignedEditor', 'name email').sort({ createdAt: -1 });
    res.json(projects);
});

app.get('/api/projects/:id', auth(['admin', 'editor', 'client']), async (req, res) => {
    const project = await Project.findById(req.params.id).populate('assignedEditor', 'name email');
    if (!project) return res.status(404).json({ message: 'Project not found' });
    res.json(project);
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

app.post('/api/projects', auth(['admin', 'client']), async (req, res, next) => {
    try {
        const project = await Project.create({ ...req.body, createdBy: req.user.id, status: 'Open' });
        const editors = await User.find({ role: 'editor', active: true });
        const baseUrl = getPublicBaseUrl(req);
        const deadlineLabel = formatServerDeadline(project.deadline);

        await Promise.allSettled(editors.flatMap((editor) => {
            const loginUrl = `${baseUrl}/#/?email=${encodeURIComponent(editor.email)}&role=editor`;
            const text = `New Project on befhue.\n\nProject: ${project.name}\nClient: ${project.clientName}\nAmount: ₹${project.amount}\nDeadline: ${deadlineLabel}\nDescription: ${project.description}\n\nSign in to accept this project:\n${loginUrl}`;
            const html = buildNewProjectEmail({ editorName: editor.name, project, deadlineLabel, loginUrl });
            return [
                sendEmail(editor.email, `New Project: ${project.name} (₹${project.amount})`, text, html),
                sendWhatsApp(editor.phone, `New project: ${project.name}. Quoted: ₹${project.amount}. Deadline: ${deadlineLabel}. Login to befhue. to claim it: ${loginUrl}`)
            ];
        }));
        res.status(201).json(project);
    } catch (error) { next(error); }
});

app.patch('/api/projects/:id', auth(['admin', 'client']), async (req, res) => {
    const allowed = ['name', 'clientName', 'footageLink', 'referenceLink', 'amount', 'description', 'deadline'];
    const update = Object.fromEntries(Object.entries(req.body).filter(([key]) => allowed.includes(key)));
    const project = await Project.findByIdAndUpdate(req.params.id, update, { new: true, runValidators: true });
    if (!project) return res.status(404).json({ message: 'Project not found' });
    res.json(project);
});

app.post('/api/projects/:id/claim', auth(['editor']), async (req, res, next) => {
    try {
        const existing = await Project.findById(req.params.id);
        if (!existing) return res.status(404).json({ message: 'Project not found' });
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
        const emailText = `Project claimed\n\nProject: ${project.name}\nClient: ${project.clientName}\nAmount: ₹${project.amount}\nDeadline: ${deadline}\nEditor: ${editorName}\nEditor email: ${editor?.email || 'Not available'}\nEditor phone: ${editor?.phone || 'Not available'}\n\nPlease open befhue. to track the project.`;
        const whatsappText = `befhue.: “${project.name}” was claimed by ${editorName} (${editor?.phone || editor?.email || 'editor'}). Deadline: ${deadline}. Amount: ₹${project.amount}.`;

        await Promise.allSettled(admins.flatMap((admin) => [
            sendEmail(admin.email, `Project claimed: ${project.name}`, emailText),
            sendWhatsApp(admin.phone, whatsappText)
        ]));

        res.json(project);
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

        const [editor, admins] = await Promise.all([
            User.findById(req.user.id).select('name email'),
            User.find({ role: 'admin', active: true }).select('email phone')
        ]);
        const adminEmails = [...new Set([process.env.ADMIN_EMAIL, ...admins.map((a) => a.email)].filter(Boolean))];
        const editorLabel = editor?.name || 'An editor';
        const baseUrl = getPublicBaseUrl(req);
        const reviewUrl = `${baseUrl}/#/review`;
        const mailText = `New video submitted for review\n\nProject: ${project.name}\nClient: ${project.clientName}\nEditor: ${editorLabel} (${editor?.email || ''})\nFinal video link: ${finalLink}\n\nOpen befhue. Review queue:\n${reviewUrl}`;
        const mailHtml = buildBrandedEmail({
            title: 'READY FOR REVIEW',
            greeting: `New submission: ${project.name}`,
            message: `${editorLabel} submitted a final video link for your review. Open the link or review queue below to approve or request rework.`,
            detailRows: [
                ['Project', project.name],
                ['Client', project.clientName],
                ['Editor', editor?.email ? `${editorLabel} (${editor.email})` : editorLabel],
                ['Amount', `₹${project.amount}`],
                ['Video Link', finalLink]
            ],
            buttonLabel: 'Open Review Queue →',
            actionUrl: reviewUrl,
            footer: 'You can approve this submission or send voice rework instructions from the Review queue.'
        });
        await Promise.allSettled([
            ...adminEmails.map((email) => sendEmail(email, `Ready for review: ${project.name}`, mailText, mailHtml)),
            ...admins.map((admin) => sendWhatsApp(admin.phone, `befhue.: ${editorLabel} submitted "${project.name}" for review. Link: ${finalLink}`))
        ]);

        res.status(201).json(submission);
    } catch (error) { next(error); }
});

app.get('/api/submissions', auth(['admin', 'editor', 'client']), async (req, res) => {
    let query = {};
    if (req.user.role === 'editor') query.editor = req.user.id;
    if (req.user.role === 'client') {
        const projects = await Project.find({ createdBy: req.user.id }).select('_id');
        query.project = { $in: projects.map((item) => item._id) };
    }
    res.json(await Submission.find(query).populate('project').populate('editor', 'name email').sort({ createdAt: -1 }));
});

app.patch('/api/submissions/:id/review', auth(['admin']), upload.single('voiceNote'), async (req, res, next) => {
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
                sendEmail(submission.editor?.email, `Rework requested: ${submission.project.name}`, `${submission.comment}\n\nOpen befhue. My projects to listen/view feedback and upload your updated edit.`),
                sendWhatsApp(submission.editor?.phone, `Rework requested for ${submission.project.name}: ${submission.comment}`)
            ]);
        } else if (action === 'approve') {
            submission.status = 'Approved'; submission.project.status = 'Admin Approved'; submission.project.adminApproved = true;
            await Promise.all([submission.save(), submission.project.save()]);
        } else return res.status(400).json({ message: 'Action must be revision or approve' });
        res.json(submission);
    } catch (error) { next(error); }
});

app.post('/api/projects/:id/client-approve', auth(['admin', 'client']), async (req, res, next) => {
    try {
        const project = await Project.findById(req.params.id);
        if (!project) return res.status(404).json({ message: 'Project not found' });
        if (!project.adminApproved) return res.status(400).json({ message: 'Admin approval is required first' });
        if (project.status === 'Completed') return res.status(409).json({ message: 'Project already completed' });
        project.clientApproved = true;
        project.status = 'Completed';
        await Promise.all([project.save(), WalletTransaction.create({ editor: project.assignedEditor, project: project._id, amount: project.amount, type: 'credit' })]);
        res.json(project);
    } catch (error) { next(error); }
});

app.get('/api/wallet', auth(['editor']), async (req, res) => {
    const transactions = await WalletTransaction.find({ editor: req.user.id }).populate('project', 'name').sort({ createdAt: -1 });
    const credits = transactions.filter((item) => item.type === 'credit').reduce((sum, item) => sum + item.amount, 0);
    const payouts = transactions.filter((item) => item.type === 'payout').reduce((sum, item) => sum + item.amount, 0);
    const payments = await Payout.find({ editor: req.user.id }).sort({ createdAt: -1 });
    res.json({ balance: credits - payouts, transactions, payments });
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
        const amount = Number(req.body.amount);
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

app.get('/api/admin/dashboard', auth(['admin']), async (req, res) => {
    const counts = await Promise.all(['Open', 'In Progress', 'Submitted', 'Revision Requested', 'Admin Approved', 'Completed'].map((status) => Project.countDocuments({ status })));
    const editors = await User.countDocuments({ role: 'editor' });
    res.json({ statuses: Object.fromEntries(['Open', 'In Progress', 'Submitted', 'Revision Requested', 'Admin Approved', 'Completed'].map((status, i) => [status, counts[i]])), editors });
});

if (!isVercel) {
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
        res.json({ token, user: { id: user._id, name: user.name, email: user.email, role: user.role } });
    } catch (error) { next(error); }
});

app.get('/api/projects/:id/messages', auth(['admin', 'editor']), async (req, res) => {
    const project = await Project.findById(req.params.id).select('assignedEditor');
    if (!project) return res.status(404).json({ message: 'Project not found' });
    if (req.user.role === 'editor' && String(project.assignedEditor) !== String(req.user.id)) {
        return res.status(403).json({ message: 'Access denied' });
    }
    const messages = await ProjectMessage.find({ project: project._id }).populate('sender', 'name role').sort({ createdAt: 1 });
    res.json(messages);
});

app.post('/api/projects/:id/messages', auth(['admin', 'editor']), upload.single('voiceNote'), async (req, res) => {
    const project = await Project.findById(req.params.id).select('assignedEditor name');
    if (!project) return res.status(404).json({ message: 'Project not found' });
    if (!project.assignedEditor) return res.status(400).json({ message: 'An editor must accept this project before private chat starts' });
    if (req.user.role === 'editor' && String(project.assignedEditor) !== String(req.user.id)) {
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

app.delete('/api/projects/:id', auth(['admin']), async (req, res) => {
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
