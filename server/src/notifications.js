import nodemailer from 'nodemailer';
import fs from 'fs';
import { fileURLToPath } from 'url';

const logoPath = fileURLToPath(new URL('../../client/public/befhue-logo.png', import.meta.url));
const hasLogoAsset = () => fs.existsSync(logoPath);

export function mailTransport(allowSelfSigned = false) {
    if (!process.env.SMTP_HOST || !process.env.SMTP_USER || !process.env.SMTP_PASS) return null;
    const port = Number(process.env.SMTP_PORT || 587);
    const skipVerify = allowSelfSigned || process.env.SMTP_TLS_REJECT_UNAUTHORIZED === 'false';
    return nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port,
        secure: port === 465,
        auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
        ...(skipVerify ? { tls: { rejectUnauthorized: false } } : {})
    });
}

const isCertError = (error) => /self-signed certificate|certificate chain|unable to verify|DEPTH_ZERO_SELF_SIGNED_CERT|SELF_SIGNED_CERT_IN_CHAIN|UNABLE_TO_VERIFY_LEAF_SIGNATURE/i.test(
    `${error?.code || ''} ${error?.message || ''}`
);

const escapeHtml = (value) => String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const renderLogoMarkup = () => hasLogoAsset()
    ? `<img src="cid:befhue-logo@befhue" alt="befhue. CREATE SOMETHING NEW" style="height:44px;width:auto;display:block;" />`
    : `<div style="font-size:24px;font-weight:900;letter-spacing:-0.8px;color:#111210;line-height:1;">bef<span style="display:inline-block;background:#ff0c1a;color:#ffffff;padding:3px 9px 4px;border-radius:7px;margin-left:2px;">hue.</span><sup style="font-size:10px;font-weight:700;margin-left:2px;">TM</sup></div><div style="font-size:9px;font-weight:800;letter-spacing:1.4px;color:#111210;margin-top:4px;">CREATE SOMETHING NEW</div>`;

export function buildBrandedEmail({ title, greeting, message, detailRows = [], buttonLabel, actionUrl, footer }) {
    const rowsHtml = detailRows
        .filter(([, value]) => value !== undefined && value !== null && String(value).trim() !== '')
        .map(([label, value]) => `<div style="margin:2px 0;"><strong>${escapeHtml(label)}:</strong> ${escapeHtml(value)}</div>`)
        .join('');

    return `
    <div style="font-family:Arial,Helvetica,sans-serif;background:#f4f5f0;padding:32px 16px;color:#171816;">
      <div style="max-width:540px;margin:0 auto;background:#ffffff;border:1px solid #e4e6df;border-radius:16px;overflow:hidden;">
        <div style="background:#ffffff;padding:22px 28px;border-bottom:1px solid #eceee8;">
          ${renderLogoMarkup()}
        </div>
        <div style="padding:28px;">
          <p style="margin:0 0 8px;font-size:11px;font-weight:800;letter-spacing:1.2px;text-transform:uppercase;color:#62685e;">${escapeHtml(title)}</p>
          <h1 style="margin:0 0 14px;font-size:22px;line-height:1.25;color:#171816;">${escapeHtml(greeting)}</h1>
          <p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:#41453d;">${escapeHtml(message)}</p>
          ${rowsHtml ? `<div style="background:#f5f7ef;border:1px solid #dde6c7;border-radius:10px;padding:14px 16px;margin-bottom:22px;font-size:13px;line-height:1.6;">${rowsHtml}</div>` : ''}
          <a href="${escapeHtml(actionUrl)}" style="display:inline-block;background:#ff0c1a;color:#ffffff;text-decoration:none;font-weight:800;font-size:14px;padding:13px 22px;border-radius:10px;">${escapeHtml(buttonLabel)}</a>
          <p style="margin:18px 0 6px;font-size:12px;color:#62685e;">If the button doesn't work, open this link in your browser:</p>
          <p style="margin:0 0 18px;font-size:12px;word-break:break-all;color:#b80914;">${escapeHtml(actionUrl)}</p>
          <p style="margin:0;font-size:12px;line-height:1.5;color:#777d73;">${escapeHtml(footer)}</p>
        </div>
      </div>
    </div>`;
}

export function buildWelcomeEmail({ title, greeting, message, roleLabel, email, buttonLabel, actionUrl, footer }) {
    return buildBrandedEmail({
        title,
        greeting,
        message,
        detailRows: [
            ['Account Role', roleLabel],
            ['Login Email', email]
        ],
        buttonLabel,
        actionUrl,
        footer
    });
}

export function buildNewProjectEmail({ editorName, project, deadlineLabel, loginUrl }) {
    const greetingName = editorName ? `Hi ${editorName},` : 'Hi,';
    return buildBrandedEmail({
        title: 'NEW PROJECT',
        greeting: `New Project: ${project.name}`,
        message: `${greetingName} a new editing project has been posted on befhue. Review the project details below and sign in to view footage and accept the project.`,
        detailRows: [
            ['Project', project.name],
            ['Client', project.clientName],
            ['Amount', `₹${project.amount}`],
            ['Deadline', deadlineLabel],
            ['Description', project.description]
        ],
        buttonLabel: 'Open Login Page →',
        actionUrl: loginUrl,
        footer: 'Click the button above to open the befhue. login page and sign in with your Email OTP.'
    });
}

const fmtInr = (value) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(Number(value || 0));
const fmtShortDate = (value) => new Date(value).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });

export function buildInvoiceEmailText(invoice, actionUrl) {
    const periodLabel = `${fmtShortDate(invoice.periodStart)} to ${fmtShortDate(invoice.periodEnd)}`;
    const rateLine = Number(invoice.ratePerVideo || 0) > 0
        ? `Rate per video: ${fmtInr(invoice.ratePerVideo)}\n`
        : '';
    const itemLines = (invoice.items || []).length > 0
        ? `\nVideos included:\n${invoice.items.map((it, idx) => `${idx + 1}. ${it.name}${it.editorName ? ` (${it.editorName})` : ''} — ${it.status}${Number(invoice.ratePerVideo || 0) === 0 ? ` · ${fmtInr(it.amount)}` : ''}`).join('\n')}\n`
        : '';
    return `befhue. Monthly Invoice — ${invoice.invoiceNumber}\n\nHi ${invoice.clientName},\n\nHere is your monthly video editing invoice for ${periodLabel}.\n\nVideos Count: ${invoice.videoCount}\n${rateLine}Subtotal: ${fmtInr(invoice.subtotal)}\n${Number(invoice.taxPercent || 0) > 0 ? `Tax (${invoice.taxPercent}%): ${fmtInr(invoice.totalAmount - invoice.subtotal)}\n` : ''}Total Amount Due: ${fmtInr(invoice.totalAmount)}\n${itemLines}${invoice.notes ? `\nNotes: ${invoice.notes}\n` : ''}\nPay & upload receipt on befhue.:\n${actionUrl}`;
}

export function buildInvoiceEmailHtml(invoice, actionUrl) {
    const periodLabel = `${fmtShortDate(invoice.periodStart)} – ${fmtShortDate(invoice.periodEnd)}`;
    const hasPerVideoRate = Number(invoice.ratePerVideo || 0) > 0;
    const taxAmount = Math.max(0, Number(invoice.totalAmount || 0) - Number(invoice.subtotal || 0));
    const itemRows = (invoice.items || []).map((item, idx) => `
        <tr>
            <td style="padding:10px 12px;border-bottom:1px solid #eceee8;font-size:13px;color:#272924;">${idx + 1}. ${escapeHtml(item.name || 'Video project')}${item.editorName ? `<div style="font-size:11px;color:#6f746a;">Editor: ${escapeHtml(item.editorName)}</div>` : ''}</td>
            <td style="padding:10px 12px;border-bottom:1px solid #eceee8;font-size:12px;color:#555a50;">${escapeHtml(item.status || 'Delivered')}</td>
            <td style="padding:10px 12px;border-bottom:1px solid #eceee8;font-size:13px;font-weight:700;text-align:right;color:#171816;">${hasPerVideoRate ? escapeHtml(fmtInr(invoice.ratePerVideo)) : escapeHtml(fmtInr(item.amount))}</td>
        </tr>`).join('');

    return `
    <div style="font-family:Arial,Helvetica,sans-serif;background:#f4f5f0;padding:32px 16px;color:#171816;">
      <div style="max-width:620px;margin:0 auto;background:#ffffff;border:1px solid #e4e6df;border-radius:16px;overflow:hidden;">
        <div style="background:#ffffff;padding:22px 28px;border-bottom:1px solid #eceee8;display:flex;justify-content:space-between;align-items:center;">
          ${renderLogoMarkup()}
          <div style="text-align:right;font-size:12px;color:#5f645b;">
            <strong style="display:block;font-size:14px;color:#171816;">INVOICE</strong>
            <span>${escapeHtml(invoice.invoiceNumber)}</span>
          </div>
        </div>
        <div style="padding:28px;">
          <div style="display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap;margin-bottom:20px;background:#f5f7ef;border:1px solid #dde6c7;border-radius:12px;padding:14px 16px;">
            <div>
              <div style="font-size:11px;font-weight:700;letter-spacing:0.8px;color:#62685e;text-transform:uppercase;">Billed To</div>
              <div style="font-size:16px;font-weight:800;color:#171816;margin-top:3px;">${escapeHtml(invoice.clientName)}</div>
              <div style="font-size:12px;color:#555a50;">${escapeHtml(invoice.clientEmail)}</div>
            </div>
            <div style="text-align:right;">
              <div style="font-size:11px;font-weight:700;letter-spacing:0.8px;color:#62685e;text-transform:uppercase;">Billing Period</div>
              <div style="font-size:13px;font-weight:700;color:#171816;margin-top:3px;">${escapeHtml(periodLabel)}</div>
              <div style="font-size:12px;color:#555a50;">Videos: <strong>${escapeHtml(invoice.videoCount)}</strong>${hasPerVideoRate ? ` × ${escapeHtml(fmtInr(invoice.ratePerVideo))}` : ''}</div>
            </div>
          </div>

          <table style="width:100%;border-collapse:collapse;margin-bottom:18px;border:1px solid #eceee8;border-radius:10px;overflow:hidden;">
            <thead>
              <tr style="background:#f8f9f5;">
                <th style="padding:10px 12px;text-align:left;font-size:11px;text-transform:uppercase;letter-spacing:0.7px;color:#62685e;border-bottom:1px solid #e4e6df;">Project / Video</th>
                <th style="padding:10px 12px;text-align:left;font-size:11px;text-transform:uppercase;letter-spacing:0.7px;color:#62685e;border-bottom:1px solid #e4e6df;">Status</th>
                <th style="padding:10px 12px;text-align:right;font-size:11px;text-transform:uppercase;letter-spacing:0.7px;color:#62685e;border-bottom:1px solid #e4e6df;">Amount</th>
              </tr>
            </thead>
            <tbody>
              ${itemRows || `<tr><td colspan="2" style="padding:12px;font-size:13px;color:#272924;">Monthly video editing package (${escapeHtml(invoice.videoCount)} videos)</td><td style="padding:12px;font-size:13px;font-weight:700;text-align:right;">${escapeHtml(fmtInr(invoice.subtotal))}</td></tr>`}
            </tbody>
          </table>

          <div style="margin-left:auto;max-width:260px;font-size:13px;line-height:1.8;margin-bottom:22px;">
            <div style="display:flex;justify-content:space-between;"><span>Videos Count:</span><strong>${escapeHtml(invoice.videoCount)}</strong></div>
            ${hasPerVideoRate ? `<div style="display:flex;justify-content:space-between;"><span>Rate / Video:</span><strong>${escapeHtml(fmtInr(invoice.ratePerVideo))}</strong></div>` : ''}
            <div style="display:flex;justify-content:space-between;"><span>Subtotal:</span><strong>${escapeHtml(fmtInr(invoice.subtotal))}</strong></div>
            ${Number(invoice.taxPercent || 0) > 0 ? `<div style="display:flex;justify-content:space-between;"><span>Tax (${escapeHtml(invoice.taxPercent)}%):</span><strong>${escapeHtml(fmtInr(taxAmount))}</strong></div>` : ''}
            <div style="display:flex;justify-content:space-between;font-size:16px;padding-top:6px;margin-top:6px;border-top:2px solid #171816;"><strong>Total Due:</strong><strong>${escapeHtml(fmtInr(invoice.totalAmount))}</strong></div>
          </div>

          ${invoice.notes ? `<div style="background:#f8f9f5;border-radius:8px;padding:12px 14px;font-size:12px;color:#41453d;margin-bottom:20px;"><strong>Notes:</strong> ${escapeHtml(invoice.notes)}</div>` : ''}

          <a href="${escapeHtml(actionUrl)}" style="display:inline-block;background:#ff0c1a;color:#ffffff;text-decoration:none;font-weight:800;font-size:14px;padding:13px 22px;border-radius:10px;">Open Payments &amp; Pay Invoice →</a>
          <p style="margin:18px 0 0;font-size:12px;color:#777d73;">Thank you for working with befhue.</p>
        </div>
      </div>
    </div>`;
}

export async function sendEmail(to, subject, text, html = null, extraAttachments = []) {
    const transport = mailTransport();
    if (!transport || !to) return;
    const senderEmail = process.env.SMTP_FROM || (process.env.SMTP_HOST?.includes('gmail') ? process.env.SMTP_USER : (process.env.ADMIN_EMAIL || process.env.SMTP_USER));
    const useLogoCid = Boolean(html && html.includes('cid:befhue-logo@befhue') && hasLogoAsset());
    const attachments = [
        ...(useLogoCid ? [{ filename: 'befhue-logo.png', path: logoPath, cid: 'befhue-logo@befhue' }] : []),
        ...(Array.isArray(extraAttachments) ? extraAttachments.filter(Boolean) : [])
    ];
    const message = {
        from: `befhue. <${senderEmail}>`,
        to,
        subject,
        text,
        ...(html ? { html } : {}),
        ...(attachments.length ? { attachments } : {})
    };
    try {
        const info = await transport.sendMail(message);
        console.log(`Email sent to ${to}: ${info?.messageId || 'ok'}`);
        return info;
    } catch (error) {
        if (process.env.SMTP_TLS_REJECT_UNAUTHORIZED === 'true' || !isCertError(error)) {
            throw error;
        }
        const fallbackTransport = mailTransport(true);
        const info = await fallbackTransport.sendMail(message);
        console.log(`Email sent (TLS fallback) to ${to}: ${info?.messageId || 'ok'}`);
        return info;
    }
}

export async function sendWhatsApp(to, message) {
    if (!process.env.WHATSAPP_PROVIDER_URL || !to) return;
    await fetch(process.env.WHATSAPP_PROVIDER_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.WHATSAPP_AUTH_TOKEN}` },
        body: JSON.stringify({ to, from: process.env.WHATSAPP_FROM, message })
    }).catch(() => undefined);
}
