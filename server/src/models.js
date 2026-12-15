import mongoose from 'mongoose';

const userSchema = new mongoose.Schema({
    name: { type: String, required: true },
    email: { type: String, required: true, unique: true, lowercase: true },
    password: { type: String, required: true },
    role: { type: String, enum: ['admin', 'project_manager', 'editor', 'client'], required: true },
    allowedRoles: { type: [{ type: String, enum: ['admin', 'project_manager', 'editor', 'client'] }], default: [] },
    phone: String,
    assignedManager: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    assignedEditors: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    monthlyVideoTarget: { type: Number, default: 0, min: 0 },
    billingDay: { type: Number, default: 25, min: 1, max: 28 },
    ratePerVideo: { type: Number, default: 0, min: 0 },
    manualVideoCount: { type: Number, default: null, min: 0 },
    autoSendInvoice: { type: Boolean, default: true },
    billingCountMode: { type: String, enum: ['given', 'completed', 'delivered'], default: 'given' },
    roleType: { type: String, enum: ['Editor', 'Designer'], default: 'Editor' },
    active: { type: Boolean, default: true },
    emailVerified: { type: Boolean, default: false },
    otpHash: String,
    otpExpires: Date,
    otpPurpose: { type: String, enum: ['signup', 'login', 'reset'] }
}, { timestamps: true });

const projectSchema = new mongoose.Schema({
    name: { type: String, required: true },
    clientName: { type: String, required: true },
    footageLink: { type: String, required: true },
    referenceLink: { type: String, default: '' },
    amount: { type: Number, required: true, min: 0 },
    description: { type: String, default: '' },
    briefVoiceUrl: { type: String, default: null },
    deadline: { type: Date, required: true },
    status: { type: String, enum: ['Open', 'In Progress', 'Submitted', 'Revision Requested', 'Admin Approved', 'Completed'], default: 'Open' },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    assignedManager: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    eligibleEditors: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    restrictedToAssignedEditors: { type: Boolean, default: false },
    assignedEditor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    acceptedAt: Date,
    clientApproved: { type: Boolean, default: false },
    adminApproved: { type: Boolean, default: false },
    clientReviewRating: { type: Number, min: 1, max: 5, default: null },
    clientEditorGoods: { type: String, default: '' },
    clientEditorBads: { type: String, default: '' },
    clientReviewComment: { type: String, default: '' },
    clientReviewedAt: { type: Date, default: null }
}, { timestamps: true });

const submissionSchema = new mongoose.Schema({
    project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true },
    editor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    link: { type: String, required: true },
    comment: String,
    voiceNoteUrl: { type: String, default: null },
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
    upiTransactionId: { type: String, trim: true },
    screenshotUrl: { type: String, default: null },
    status: { type: String, enum: ['pending', 'received'], default: 'pending' },
    receivedAt: Date
}, { timestamps: true });

const pendingSignupSchema = new mongoose.Schema({
    name: { type: String, required: true },
    email: { type: String, required: true, unique: true, lowercase: true },
    password: { type: String, required: true },
    phone: String,
    otpHash: { type: String, required: true },
    otpExpires: { type: Date, required: true, expires: 0 }
}, { timestamps: true });

const messageSchema = new mongoose.Schema({
    project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
    sender: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    senderRole: { type: String, enum: ['admin', 'project_manager', 'editor', 'client'], required: true },
    text: { type: String, trim: true, default: '' },
    voiceNoteUrl: { type: String, default: null }
}, { timestamps: true });

const userInviteSchema = new mongoose.Schema({
    name: { type: String, trim: true, default: '' },
    email: { type: String, required: true, lowercase: true, trim: true, index: true },
    role: { type: String, enum: ['admin', 'project_manager', 'editor', 'client'], required: true },
    allowedRoles: { type: [{ type: String, enum: ['admin', 'project_manager', 'editor', 'client'] }], default: [] },
    roleType: { type: String, enum: ['Editor', 'Designer'], default: 'Editor' },
    assignedManager: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    tokenHash: { type: String, required: true, unique: true },
    invitedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    expiresAt: { type: Date, required: true },
    usedAt: { type: Date, default: null }
}, { timestamps: true });

const clientPaymentSchema = new mongoose.Schema({
    client: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', default: null },
    amount: { type: Number, required: true, min: 1 },
    transactionId: { type: String, trim: true, default: '' },
    paymentMethod: { type: String, trim: true, default: 'UPI / Bank' },
    screenshotUrl: { type: String, default: null },
    note: { type: String, trim: true, default: '' },
    status: { type: String, enum: ['Pending Verification', 'Paid', 'Rejected'], default: 'Paid' }
}, { timestamps: true });

const monthlyStatSchema = new mongoose.Schema({
    monthKey: { type: String, required: true, index: true },
    scopeType: { type: String, enum: ['workspace', 'client'], required: true },
    scopeId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    monthLabel: { type: String, required: true },
    statuses: {
        Open: { type: Number, default: 0 },
        'In Progress': { type: Number, default: 0 },
        Submitted: { type: Number, default: 0 },
        'Revision Requested': { type: Number, default: 0 },
        'Admin Approved': { type: Number, default: 0 },
        Completed: { type: Number, default: 0 }
    },
    summary: {
        totalProjects: { type: Number, default: 0 },
        givenByClient: { type: Number, default: 0 },
        doneByEditor: { type: Number, default: 0 },
        assignedByManager: { type: Number, default: 0 },
        totalAmount: { type: Number, default: 0 },
        clientPaymentsCount: { type: Number, default: 0 },
        clientPaymentsTotal: { type: Number, default: 0 }
    },
    projects: [{
        projectId: { type: mongoose.Schema.Types.ObjectId, ref: 'Project' },
        name: String,
        clientName: String,
        managerName: String,
        editorName: String,
        status: String,
        amount: Number,
        createdAt: Date
    }],
    finalized: { type: Boolean, default: false },
    archivedAt: { type: Date, default: null }
}, { timestamps: true });
monthlyStatSchema.index({ monthKey: 1, scopeType: 1, scopeId: 1 }, { unique: true });

const directMessageSchema = new mongoose.Schema({
    participantsKey: { type: String, required: true, index: true },
    sender: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    recipient: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    senderRole: { type: String, enum: ['admin', 'project_manager', 'editor', 'client'], required: true },
    text: { type: String, trim: true, default: '' },
    voiceNoteUrl: { type: String, default: null }
}, { timestamps: true });

const invoiceSchema = new mongoose.Schema({
    invoiceNumber: { type: String, required: true, unique: true, trim: true },
    client: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    clientName: { type: String, required: true },
    clientEmail: { type: String, required: true, lowercase: true },
    monthKey: { type: String, required: true },
    periodStart: { type: Date, required: true },
    periodEnd: { type: Date, required: true },
    billingDay: { type: Number, default: 25, min: 1, max: 28 },
    videoCount: { type: Number, required: true, min: 0 },
    autoCalculatedCount: { type: Number, default: 0, min: 0 },
    ratePerVideo: { type: Number, default: 0, min: 0 },
    taxPercent: { type: Number, default: 0, min: 0, max: 100 },
    subtotal: { type: Number, required: true, min: 0 },
    totalAmount: { type: Number, required: true, min: 0 },
    items: [{
        projectId: { type: mongoose.Schema.Types.ObjectId, ref: 'Project' },
        name: String,
        editorName: String,
        status: String,
        givenAt: Date,
        deliveredAt: Date,
        amount: { type: Number, default: 0 }
    }],
    notes: { type: String, default: '' },
    customValues: { type: mongoose.Schema.Types.Mixed, default: {} },
    templateUsed: { type: Boolean, default: false },
    status: { type: String, enum: ['Draft', 'Sent', 'Paid'], default: 'Draft' },
    autoGenerated: { type: Boolean, default: false },
    sentAt: { type: Date, default: null },
    emailError: { type: String, default: '' },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }
}, { timestamps: true });

const invoiceTemplateSchema = new mongoose.Schema({
    name: { type: String, required: true, trim: true },
    mimeType: { type: String, default: 'application/pdf' },
    pdfBase64: { type: String, required: true },
    pageCount: { type: Number, default: 1 },
    detectedPlaceholders: [{ type: String }],
    customPlaceholders: [{ type: String }],
    active: { type: Boolean, default: true },
    uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }
}, { timestamps: true });

const appNotificationSchema = new mongoose.Schema({
    recipient: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    recipientRole: { type: String, enum: ['admin', 'project_manager', 'editor', 'client'], required: true },
    type: { type: String, enum: ['project_uploaded', 'review_submitted', 'client_approved', 'client_rework', 'client_payment'], required: true },
    title: { type: String, required: true, trim: true },
    body: { type: String, required: true, trim: true },
    route: { type: String, default: '#/dashboard' },
    projectId: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', default: null },
    read: { type: Boolean, default: false },
    createdAt: { type: Date, default: Date.now, expires: 60 * 60 * 24 * 14 }
});

appNotificationSchema.index({ recipient: 1, recipientRole: 1, createdAt: -1 });

export const User = mongoose.model('User', userSchema);
export const PendingSignup = mongoose.model('PendingSignup', pendingSignupSchema);
export const Project = mongoose.model('Project', projectSchema);
export const Submission = mongoose.model('Submission', submissionSchema);
export const WalletTransaction = mongoose.model('WalletTransaction', transactionSchema);
export const Payout = mongoose.model('Payout', payoutSchema);
export const ProjectMessage = mongoose.model('ProjectMessage', messageSchema);
export const UserInvite = mongoose.model('UserInvite', userInviteSchema);
export const ClientPayment = mongoose.model('ClientPayment', clientPaymentSchema);
export const MonthlyStat = mongoose.model('MonthlyStat', monthlyStatSchema);
export const DirectMessage = mongoose.model('DirectMessage', directMessageSchema);
export const Invoice = mongoose.model('Invoice', invoiceSchema);
export const InvoiceTemplate = mongoose.model('InvoiceTemplate', invoiceTemplateSchema);
export const AppNotification = mongoose.model('AppNotification', appNotificationSchema);
