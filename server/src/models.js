import mongoose from 'mongoose';

const userSchema = new mongoose.Schema({
    name: { type: String, required: true },
    email: { type: String, required: true, unique: true, lowercase: true },
    password: { type: String, required: true },
    role: { type: String, enum: ['admin', 'client', 'editor'], required: true },
    phone: String,
    roleType: { type: String, enum: ['Editor', 'Designer'], default: 'Editor' },
    active: { type: Boolean, default: true },
    emailVerified: { type: Boolean, default: false },
    otpHash: String,
    otpExpires: Date,
    otpPurpose: { type: String, enum: ['signup', 'login'] }
}, { timestamps: true });

const projectSchema = new mongoose.Schema({
    name: { type: String, required: true },
    clientName: { type: String, required: true },
    footageLink: { type: String, required: true },
    referenceLink: String,
    amount: { type: Number, required: true, min: 0 },
    description: { type: String, required: true },
    deadline: { type: Date, required: true },
    status: { type: String, enum: ['Open', 'In Progress', 'Submitted', 'Revision Requested', 'Admin Approved', 'Completed'], default: 'Open' },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    assignedEditor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    clientApproved: { type: Boolean, default: false },
    adminApproved: { type: Boolean, default: false }
}, { timestamps: true });

const submissionSchema = new mongoose.Schema({
    project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true },
    editor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    link: { type: String, required: true },
    comment: String,
    status: { type: String, enum: ['Submitted', 'Revision Requested', 'Approved'], default: 'Submitted' }
}, { timestamps: true });

const transactionSchema = new mongoose.Schema({
    editor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project' },
    amount: { type: Number, required: true },
    type: { type: String, enum: ['credit', 'payout'], required: true }
}, { timestamps: true });

const payoutSchema = new mongoose.Schema({
    editor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    amount: { type: Number, required: true },
    screenshotUrl: { type: String, default: null },
    status: { type: String, enum: ['pending', 'received'], default: 'pending' },
    receivedAt: Date
}, { timestamps: true });

export const User = mongoose.model('User', userSchema);
export const Project = mongoose.model('Project', projectSchema);
export const Submission = mongoose.model('Submission', submissionSchema);
export const WalletTransaction = mongoose.model('WalletTransaction', transactionSchema);
export const Payout = mongoose.model('Payout', payoutSchema);
