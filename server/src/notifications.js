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

export async function sendEmail(to, subject, text) {
    const transport = mailTransport();
    if (!transport || !to) return;
    const senderEmail = process.env.SMTP_FROM || (process.env.SMTP_HOST?.includes('gmail') ? process.env.SMTP_USER : (process.env.ADMIN_EMAIL || process.env.SMTP_USER));
    const message = { from: `FrameFlow <${senderEmail}>`, to, subject, text };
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
