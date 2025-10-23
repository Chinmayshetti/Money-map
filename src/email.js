const nodemailer = require('nodemailer');

function createTransport() {
  if (process.env.SMTP_URL) {
    return nodemailer.createTransport(process.env.SMTP_URL);
  }
  const host = process.env.SMTP_HOST;
  const port = parseInt(process.env.SMTP_PORT || '587', 10);
  const secure = port === 465;
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  if (!host || !user || !pass) {
    return nodemailer.createTransport({ jsonTransport: true });
  }
  return nodemailer.createTransport({ host, port, secure, auth: { user, pass } });
}

async function sendSummaryEmail({ to, subject, html }) {
  const transporter = createTransport();
  const info = await transporter.sendMail({ from: process.env.MAIL_FROM || 'noreply@example.com', to, subject, html });
  return info;
}

module.exports = { sendSummaryEmail };
