import nodemailer from 'nodemailer';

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

export function buildWelcomeEmail({ title, greeting, message, roleLabel, email, buttonLabel, actionUrl, footer }) {
    return `
    <div style="font-family:Arial,Helvetica,sans-serif;background:#f4f5f0;padding:32px 16px;color:#171816;">
      <div style="max-width:540px;margin:0 auto;background:#ffffff;border:1px solid #e4e6df;border-radius:16px;overflow:hidden;">
        <div style="background:#111210;padding:22px 28px;color:#ffffff;">
          <span style="display:inline-block;width:28px;height:28px;line-height:28px;text-align:center;border-radius:8px;background:#c7f36b;color:#111210;font-weight:900;margin-right:10px;">F</span>
          <strong style="font-size:18px;vertical-align:middle;">FrameFlow</strong>
        </div>
        <div style="padding:28px;">
          <p style="margin:0 0 8px;font-size:11px;font-weight:800;letter-spacing:1.2px;text-transform:uppercase;color:#62685e;">${escapeHtml(title)}</p>
          <h1 style="margin:0 0 14px;font-size:22px;line-height:1.25;color:#171816;">${escapeHtml(greeting)}</h1>
          <p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:#41453d;">${escapeHtml(message)}</p>
          <div style="background:#f5f7ef;border:1px solid #dde6c7;border-radius:10px;padding:14px 16px;margin-bottom:22px;font-size:13px;line-height:1.6;">
            <div><strong>Account Role:</strong> ${escapeHtml(roleLabel)}</div>
            <div><strong>Login Email:</strong> ${escapeHtml(email)}</div>
          </div>
          <a href="${escapeHtml(actionUrl)}" style="display:inline-block;background:#c7f36b;color:#111210;text-decoration:none;font-weight:800;font-size:14px;padding:13px 22px;border-radius:10px;">${escapeHtml(buttonLabel)}</a>
          <p style="margin:18px 0 6px;font-size:12px;color:#62685e;">If the button doesn't work, open this link in your browser:</p>
          <p style="margin:0 0 18px;font-size:12px;word-break:break-all;color:#3d5616;">${escapeHtml(actionUrl)}</p>
          <p style="margin:0;font-size:12px;line-height:1.5;color:#777d73;">${escapeHtml(footer)}</p>
        </div>
      </div>
    </div>`;
}

export async function sendEmail(to, subject, text, html = null) {
    const transport = mailTransport();
    if (!transport || !to) return;
    const senderEmail = process.env.SMTP_FROM || (process.env.SMTP_HOST?.includes('gmail') ? process.env.SMTP_USER : (process.env.ADMIN_EMAIL || process.env.SMTP_USER));
    const message = {
        from: `FrameFlow <${senderEmail}>`,
        to,
        subject,
        text,
        ...(html ? { html } : {})
    };
    try {
        await transport.sendMail(message);
    } catch (error) {
        if (process.env.SMTP_TLS_REJECT_UNAUTHORIZED === 'true' || !isCertError(error)) {
            throw error;
        }
        const fallbackTransport = mailTransport(true);
        await fallbackTransport.sendMail(message);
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
