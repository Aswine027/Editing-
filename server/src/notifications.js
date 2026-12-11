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

export async function sendEmail(to, subject, text, html = null) {
    const transport = mailTransport();
    if (!transport || !to) return;
    const senderEmail = process.env.SMTP_FROM || (process.env.SMTP_HOST?.includes('gmail') ? process.env.SMTP_USER : (process.env.ADMIN_EMAIL || process.env.SMTP_USER));
    const useLogoCid = Boolean(html && html.includes('cid:befhue-logo@befhue') && hasLogoAsset());
    const message = {
        from: `befhue. <${senderEmail}>`,
        to,
        subject,
        text,
        ...(html ? { html } : {}),
        ...(useLogoCid ? { attachments: [{ filename: 'befhue-logo.png', path: logoPath, cid: 'befhue-logo@befhue' }] } : {})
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
