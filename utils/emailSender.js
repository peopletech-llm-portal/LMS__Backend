// Lightweight email sender utility with nodemailer fallback.
// It tries to use SMTP settings from environment variables.
// If nodemailer is not installed or SMTP is not configured, it will log the message
// and return false so callers can fall back to dev behavior.

async function sendResetEmail(to, resetUrl) {
  try {
    // lazy-require so code still runs if nodemailer isn't installed
    const nodemailer = require('nodemailer');

    const host = process.env.SMTP_HOST;
    const port = process.env.SMTP_PORT ? parseInt(process.env.SMTP_PORT, 10) : undefined;
    const user = process.env.SMTP_USER;
    const pass = process.env.SMTP_PASS;
    const from = process.env.SMTP_FROM || `no-reply@${process.env.SMTP_HOST || 'localhost'}`;

    if (!host || !port) {
      console.warn('SMTP host/port not configured (SMTP_HOST/SMTP_PORT). Email will not be sent.');
      return false;
    }

    const transportOptions = {
      host,
      port,
      secure: port === 465 // true for 465, false for other ports
    };

    // Only include auth when user/pass are present (MailHog / local SMTP often don't use auth)
    if (user && pass) transportOptions.auth = { user, pass };

    const transporter = nodemailer.createTransport(transportOptions);

    const html = `
      <p>Hello,</p>
      <p>You requested a password reset. Click the link below to set a new password (link expires in 1 hour):</p>
      <p><a href="${resetUrl}">Reset your password</a></p>
      <p>If you did not request this, please ignore this email.</p>
    `;

    const info = await transporter.sendMail({
      from,
      to,
      subject: 'Password reset for your account',
      text: `Reset your password: ${resetUrl}`,
      html
    });

    console.log('Reset email sent:', info && info.messageId ? info.messageId : info);
    return true;
  } catch (err) {
    if (err.code === 'MODULE_NOT_FOUND') {
      console.warn('nodemailer is not installed. Run `npm install nodemailer` in the backend to enable SMTP sending.');
    } else {
      console.error('Error sending reset email:', err);
    }
    return false;
  }
}

module.exports = { sendResetEmail };
