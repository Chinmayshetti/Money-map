import nodemailer from 'nodemailer';

const smtpHost = process.env.SMTP_HOST;
const smtpPort = parseInt(process.env.SMTP_PORT || '587', 10);
const smtpUser = process.env.SMTP_USER;
const smtpPass = process.env.SMTP_PASS;
const smtpSecure = String(process.env.SMTP_SECURE || 'false').toLowerCase() === 'true';

let transporter = null;

export function getTransporter() {
  if (!transporter) {
    if (!smtpHost || !smtpUser || !smtpPass) {
      throw new Error('SMTP configuration missing. Set SMTP_HOST, SMTP_USER, SMTP_PASS');
    }
    transporter = nodemailer.createTransport({
      host: smtpHost,
      port: smtpPort,
      secure: smtpSecure,
      auth: { user: smtpUser, pass: smtpPass },
    });
  }
  return transporter;
}

export async function sendSummaryEmail({ to, subject, html, text }) {
  const t = getTransporter();
  const from = process.env.SMTP_FROM || smtpUser;
  const info = await t.sendMail({ from, to, subject, html, text });
  return info;
}

export function renderSummaryHtml({ fromDate, toDate, sales, expenses, purchases, profit }) {
  return `
    <div>
      <h2>Shop Daily Summary</h2>
      <p>Range: ${fromDate} to ${toDate}</p>
      <ul>
        <li>Sales: ₹${sales.toFixed(2)}</li>
        <li>Purchases: ₹${purchases.toFixed(2)}</li>
        <li>Expenses: ₹${expenses.toFixed(2)}</li>
        <li><strong>Profit: ₹${profit.toFixed(2)}</strong></li>
      </ul>
    </div>
  `;
}
