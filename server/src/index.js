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
import { User, Project, Submission, WalletTransaction, Payout } from './models.js';
import { sendEmail, sendWhatsApp, mailTransport } from './notifications.js';

const app = express();
const isVercel = Boolean(process.env.VERCEL);

const generateOtp = () => String(crypto.randomInt(100000, 1000000));
const hashOtp = (otp) => crypto.createHash('sha256').update(String(otp)).digest('hex');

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
        const { email, password, role } = req.body;
        const user = await User.findOne({ email: email?.toLowerCase(), active: true });
        if (!user || !(await bcrypt.compare(password || '', user.password))) return res.status(401).json({ message: 'Invalid email or password' });
        if (role && ['admin', 'editor'].includes(role) && user.role !== role) return res.status(403).json({ message: `This account is not an ${role}` });
        const token = jwt.sign({ id: user._id, role: user.role, name: user.name }, process.env.JWT_SECRET || 'dev-secret', { expiresIn: '7d' });
        res.json({ token, user: { id: user._id, name: user.name, email: user.email, role: user.role } });
    } catch (error) { next(error); }
});

app.post('/api/auth/admin/signup', async (req, res, next) => {
    try {
        const { name, email, password, phone, signupCode } = req.body;
        const normalizedEmail = email?.toLowerCase().trim();
        if (!process.env.ADMIN_SIGNUP_CODE || signupCode !== process.env.ADMIN_SIGNUP_CODE) {
            return res.status(403).json({ message: 'A valid admin signup code is required' });
        }
        if (!name?.trim() || !normalizedEmail || !password || password.length < 8) {
            return res.status(400).json({ message: 'Name, email and an 8-character password are required' });
        }
        if (await User.findOne({ email: normalizedEmail })) {
            return res.status(409).json({ message: 'An account with this email already exists' });
        }
        await User.create({
            name: name.trim(), email: normalizedEmail, password: await bcrypt.hash(password, 10),
            role: 'admin', phone: phone?.trim(), active: true, emailVerified: true
        });
        res.status(201).json({ message: 'Admin account created. You can now sign in.' });
    } catch (error) { next(error); }
});

app.get('/api/me', auth(), async (req, res) => {
    const user = await User.findById(req.user.id).select('-password');
    res.json(user);
});

app.patch('/api/me', auth(['admin', 'client', 'editor']), async (req, res, next) => {
    try {
        const allowed = ['name', 'email', 'phone'];
        const updates = Object.fromEntries(Object.entries(req.body).filter(([key]) => allowed.includes(key)));
        if (updates.email) updates.email = updates.email.toLowerCase().trim();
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
        await sendEmail(admin.email, 'FrameFlow notification test', 'This is a test notification from your FrameFlow admin workspace.');
        await sendWhatsApp(admin.phone, 'FrameFlow test message: your WhatsApp notifications are configured.');
        res.json({ message: 'Test notification sent', email: admin.email, phone: admin.phone || null });
    } catch (error) { next(error); }
});

app.post('/api/admin/editors', auth(['admin']), async (req, res, next) => {
    try {
        const password = await bcrypt.hash(req.body.password || 'Password123!', 10);
        const user = await User.create({ ...req.body, role: 'editor', roleType: req.body.roleType || 'Editor', password, emailVerified: true });
        res.status(201).json(await User.findById(user._id).select('-password'));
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

app.post('/api/projects', auth(['admin', 'client']), async (req, res, next) => {
    try {
        const project = await Project.create({ ...req.body, createdBy: req.user.id, status: 'Open' });
        const editors = await User.find({ role: 'editor', active: true });
        await Promise.all(editors.flatMap((editor) => [
            sendEmail(editor.email, 'New editing project available', `${project.name} is open. Deadline: ${new Date(project.deadline).toLocaleDateString()}`),
            sendWhatsApp(editor.phone, `New project: ${project.name}. Quoted: ₹${project.amount}. Login to FrameFlow to claim it.`)
        ]));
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
        const project = await Project.findOneAndUpdate(
            { _id: req.params.id, status: 'Open', assignedEditor: null },
            { $set: { status: 'In Progress', assignedEditor: req.user.id } },
            { new: true }
        );
        if (!project) return res.status(409).json({ message: 'This project was just claimed by another editor' });

        const [editor, admins] = await Promise.all([
            User.findById(req.user.id).select('name email phone'),
            User.find({ role: 'admin', active: true }).select('name email phone')
        ]);

        const editorName = editor?.name || 'An editor';
        const deadline = new Date(project.deadline).toLocaleDateString('en-IN');
        const emailText = `Project claimed\n\nProject: ${project.name}\nClient: ${project.clientName}\nAmount: ₹${project.amount}\nDeadline: ${deadline}\nEditor: ${editorName}\nEditor email: ${editor?.email || 'Not available'}\nEditor phone: ${editor?.phone || 'Not available'}\n\nPlease open FrameFlow to track the project.`;
        const whatsappText = `FrameFlow: “${project.name}” was claimed by ${editorName} (${editor?.phone || editor?.email || 'editor'}). Deadline: ${deadline}. Amount: ₹${project.amount}.`;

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
        if (!/^https?:\/\//i.test(req.body.link || '')) return res.status(400).json({ message: 'Enter a valid Drive or YouTube link' });
        const submission = await Submission.create({ project: project._id, editor: req.user.id, link: req.body.link, status: 'Submitted' });
        project.status = 'Submitted';
        await project.save();
        await sendEmail(process.env.ADMIN_EMAIL, 'Project submission ready for review', `${project.name} was submitted for review`);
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

app.patch('/api/submissions/:id/review', auth(['admin']), async (req, res, next) => {
    try {
        const submission = await Submission.findById(req.params.id).populate('project').populate('editor');
        if (!submission) return res.status(404).json({ message: 'Submission not found' });
        const { action, comment } = req.body;
        if (action === 'revision') {
            submission.status = 'Revision Requested'; submission.comment = comment || 'Please revise the project';
            submission.project.status = 'Revision Requested'; submission.project.adminApproved = false;
            await Promise.all([submission.save(), submission.project.save(), sendEmail(submission.editor.email, 'Revision requested', comment || 'Please revise the project'), sendWhatsApp(submission.editor.phone, `Revision requested for ${submission.project.name}: ${comment || ''}`)]);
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

const storage = isVercel
    ? multer.memoryStorage()
    : multer.diskStorage({ destination: uploadDir, filename: (_, file, cb) => cb(null, `${Date.now()}-${file.originalname.replace(/[^a-z0-9_.-]/gi, '_')}`) });
const upload = multer({ storage, limits: { fileSize: (isVercel ? 4 : 5) * 1024 * 1024 } });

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
    try {
        const amount = Number(req.body.amount);
        if (!req.file || !req.body.editorId || amount <= 0) return res.status(400).json({ message: 'Editor, amount and screenshot are required' });
        const screenshotUrl = isVercel
            ? `data:${req.file.mimetype};base64,${req.file.buffer.toString('base64')}`
            : `/uploads/${req.file.filename}`;
        const payout = await Payout.create({ editor: req.body.editorId, amount, screenshotUrl });
        res.status(201).json(payout);
    } catch (error) { next(error); }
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
        const editors = await User.find({ role: 'editor', active: true });
        for (const editor of editors) {
            const start = new Date(); start.setMonth(start.getMonth() - 1, 1); start.setHours(0, 0, 0, 0);
            const end = new Date(start); end.setMonth(end.getMonth() + 1);
            const projects = await Project.find({ assignedEditor: editor._id, status: 'Completed', updatedAt: { $gte: start, $lt: end } });
            const total = projects.reduce((sum, project) => sum + project.amount, 0);
            await sendEmail(editor.email, 'Your monthly pay slip', `Pay slip: ${projects.length} completed projects, total earned ₹${total}.`);
        }
    });
}

app.post('/api/auth/editor/signup', async (req, res, next) => {
    try {
        const { name, email, password, phone } = req.body;
        const normalizedEmail = email?.toLowerCase().trim();
        if (!mailTransport()) return res.status(503).json({ message: 'Email OTP is not configured. Set SMTP settings in server/.env.' });
        if (!name?.trim() || !normalizedEmail || !password || password.length < 8) {
            return res.status(400).json({ message: 'Name, email and an 8-character password are required' });
        }
        if (await User.findOne({ email: normalizedEmail })) {
            return res.status(409).json({ message: 'An account with this email already exists' });
        }
        const otp = generateOtp();
        const user = await User.create({
            name: name.trim(), email: normalizedEmail, password: await bcrypt.hash(password, 10),
            role: 'editor', phone: phone?.trim(), active: true, emailVerified: false,
            otpHash: hashOtp(otp), otpExpires: new Date(Date.now() + 10 * 60 * 1000), otpPurpose: 'signup'
        });
        await sendEmail(normalizedEmail, 'Verify your FrameFlow editor account', `Your FrameFlow verification code is ${otp}. It expires in 10 minutes.`);
        res.status(201).json({ message: 'Account created. Enter the OTP sent to your email.', userId: user._id });
    } catch (error) { next(error); }
});

app.post('/api/auth/editor/otp/request', async (req, res, next) => {
    try {
        if (!mailTransport()) return res.status(503).json({ message: 'Email OTP is not configured. Set SMTP settings in server/.env.' });
        const normalizedEmail = req.body.email?.toLowerCase().trim();
        const purpose = req.body.purpose === 'signup' ? 'signup' : 'login';
        const user = await User.findOne({ email: normalizedEmail, role: 'editor', active: true });
        if (!user) return res.status(404).json({ message: 'No active editor account found for this email' });
        if (purpose === 'login' && !user.emailVerified) return res.status(403).json({ message: 'Verify your email first' });
        if (purpose === 'signup' && user.emailVerified) return res.status(409).json({ message: 'This email is already verified' });
        const otp = generateOtp();
        user.otpHash = hashOtp(otp);
        user.otpExpires = new Date(Date.now() + 10 * 60 * 1000);
        user.otpPurpose = purpose;
        await user.save();
        await sendEmail(normalizedEmail, purpose === 'signup' ? 'Verify your FrameFlow editor account' : 'Your FrameFlow login code', purpose === 'signup' ? `Your FrameFlow verification code is ${otp}. It expires in 10 minutes.` : `Your login code is ${otp}. It expires in 10 minutes.`);
        res.json({ message: 'A 6-digit login code was sent to your email.' });
    } catch (error) { next(error); }
});

app.post('/api/auth/editor/otp/verify', async (req, res, next) => {
    try {
        const normalizedEmail = req.body.email?.toLowerCase().trim();
        const { otp, purpose = 'login' } = req.body;
        const user = await User.findOne({ email: normalizedEmail, role: 'editor', active: true });
        if (!user || !user.otpHash || !user.otpExpires) return res.status(400).json({ message: 'Request a new OTP first' });
        if (user.otpExpires < new Date()) return res.status(400).json({ message: 'OTP has expired. Request a new one.' });
        if (user.otpPurpose !== purpose) return res.status(400).json({ message: 'Invalid OTP purpose' });
        if (hashOtp(String(otp || '')) !== user.otpHash) return res.status(400).json({ message: 'Invalid OTP' });

        user.otpHash = undefined;
        user.otpExpires = undefined;
        user.otpPurpose = undefined;
        if (purpose === 'signup') user.emailVerified = true;
        await user.save();

        const token = jwt.sign({ id: user._id, role: user.role, name: user.name }, process.env.JWT_SECRET || 'dev-secret', { expiresIn: '7d' });
        res.json({ token, user: { id: user._id, name: user.name, email: user.email, role: user.role } });
    } catch (error) { next(error); }
});

app.delete('/api/projects/:id', auth(['admin']), async (req, res) => {
    const project = await Project.findByIdAndDelete(req.params.id);
    if (!project) return res.status(404).json({ message: 'Project not found' });
    await Submission.deleteMany({ project: req.params.id });
    res.json({ message: 'Project deleted' });
});

app.use((error, req, res, next) => {
    console.error(error);
    res.status(error.status || 500).json({ message: error.message || 'Server error' });
});

const port = process.env.PORT || 5000;
let mongoServer = null;
let readyPromise = null;

async function initializeServer() {
    if (mongoose.connection.readyState !== 1) {
        try {
            await mongoose.connect(process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/frameflow', { serverSelectionTimeoutMS: 5000 });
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
        admin = await User.create({
            name: 'Aswin',
            email: adminEmail,
            password: await bcrypt.hash('Aswin@2005', 10),
            role: 'admin',
            phone: '919000000001'
        });

        const clientPassword = await bcrypt.hash('Password123!', 10);
        const client = await User.create({ name: 'Demo Client', email: 'client@frameflow.test', password: clientPassword, role: 'client', phone: '919000000002' });
        const arun = await User.create({ name: 'Arun Editor', email: 'arun@frameflow.test', password: clientPassword, role: 'editor', phone: '919000000003', emailVerified: true });
        await User.create({ name: 'Priya Editor', email: 'priya@frameflow.test', password: clientPassword, role: 'editor', phone: '919000000004', emailVerified: true });

        await Project.insertMany([
            { name: 'Brand Reel — July', clientName: 'Northstar Foods', footageLink: 'https://drive.google.com/', referenceLink: 'https://youtube.com/', amount: 6500, description: 'Create a fast, energetic 30-second brand reel with clean motion cuts and captions.', deadline: new Date(Date.now() + 4 * 86400000), status: 'Open', createdBy: admin._id },
            { name: 'Podcast Launch Teaser', clientName: 'Studio 11', footageLink: 'https://drive.google.com/', referenceLink: 'https://youtube.com/', amount: 4200, description: 'Turn interview excerpts into a polished 45-second launch teaser.', deadline: new Date(Date.now() + 7 * 86400000), status: 'Open', createdBy: client._id },
            { name: 'Founder Story Edit', clientName: 'Lumina Labs', footageLink: 'https://drive.google.com/', referenceLink: 'https://youtube.com/', amount: 8000, description: 'A cinematic 90-second founder story with tasteful music and branded titles.', deadline: new Date(Date.now() + 6 * 86400000), status: 'In Progress', createdBy: admin._id, assignedEditor: arun._id }
        ]);
    }
}

function ensureReady() {
    if (!readyPromise) {
        readyPromise = initializeServer().catch((error) => {
            readyPromise = null;
            throw error;
        });
    }
    return readyPromise;
}

if (!isVercel) {
    await ensureReady();
    app.listen(port, () => console.log(`FrameFlow API listening on port ${port}`));

    process.on('SIGINT', async () => {
        await mongoose.disconnect();
        if (mongoServer) await mongoServer.stop();
        process.exit(0);
    });
}

export default app;
