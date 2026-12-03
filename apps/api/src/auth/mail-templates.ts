/**
 * Transactional email content.
 *
 * Every message ships both an HTML and a plain-text part. That is partly
 * courtesy and partly deliverability: a multipart message with a real text
 * alternative scores markedly better with spam filters than HTML alone, and
 * several corporate gateways reject HTML-only mail outright.
 *
 * The markup is deliberately old-fashioned — tables, inline styles, no external
 * CSS or images — because that is what Outlook and Gmail actually render.
 */

export interface BrandInfo {
  name: string;
  primaryColor: string;
  supportEmail: string;
  footerText: string;
  appUrl: string;
}

export interface MailContent {
  subject: string;
  /** Short line shown in the inbox preview next to the subject. */
  preheader: string;
  html: string;
  text: string;
}

const MUTED = '#8b949e';
const INK = '#e6e9ee';
const SURFACE = '#141a21';
const CANVAS = '#0b0e11';
const HAIRLINE = '#232b35';

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** A large, spaced code that survives being read aloud or retyped. */
function codeBlock(code: string, color: string): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:24px 0">
    <tr><td align="center" style="background:${CANVAS};border:1px solid ${HAIRLINE};border-radius:12px;padding:20px 16px">
      <div style="font-family:'SFMono-Regular',Consolas,'Liberation Mono',monospace;font-size:30px;font-weight:700;letter-spacing:9px;color:${color};line-height:1">${escapeHtml(code)}</div>
    </td></tr>
  </table>`;
}

function button(href: string, text: string, color: string): string {
  // The nested table plus bgcolor is what makes a button render in Outlook.
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0">
    <tr><td align="center" bgcolor="${color}" style="border-radius:10px">
      <a href="${href}" style="display:inline-block;padding:13px 28px;font-family:Arial,Helvetica,sans-serif;font-size:14px;font-weight:700;color:#0b0e11;text-decoration:none;border-radius:10px">${escapeHtml(text)}</a>
    </td></tr>
  </table>`;
}

function facts(rows: [string, string][]): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:20px 0;border:1px solid ${HAIRLINE};border-radius:12px">
    ${rows
      .map(
        ([k, v], i) =>
          `<tr>
            <td style="padding:11px 16px;font-size:12px;color:${MUTED};${i ? `border-top:1px solid ${HAIRLINE}` : ''}">${escapeHtml(k)}</td>
            <td align="right" style="padding:11px 16px;font-family:'SFMono-Regular',Consolas,monospace;font-size:12px;color:${INK};${i ? `border-top:1px solid ${HAIRLINE}` : ''}">${escapeHtml(v)}</td>
          </tr>`,
      )
      .join('')}
  </table>`;
}

/** Wraps body markup in the shared shell. */
export function layout(brand: BrandInfo, preheader: string, body: string): string {
  const color = brand.primaryColor || '#e0a52a';
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="dark light">
<title>${escapeHtml(brand.name)}</title>
</head>
<body style="margin:0;padding:0;background:${CANVAS};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;height:0;width:0">${escapeHtml(preheader)}</div>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background:${CANVAS}">
  <tr><td align="center" style="padding:32px 16px">
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="max-width:560px">
      <tr><td style="padding-bottom:20px">
        <span style="font-family:Arial,Helvetica,sans-serif;font-size:19px;font-weight:700;color:${color}">${escapeHtml(brand.name)}</span>
      </td></tr>
      <tr><td style="background:${SURFACE};border:1px solid ${HAIRLINE};border-radius:14px;padding:28px 24px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.65;color:${INK}">
        ${body}
      </td></tr>
      <tr><td style="padding-top:20px;font-family:Arial,Helvetica,sans-serif;font-size:11px;line-height:1.7;color:${MUTED}">
        ${escapeHtml(brand.footerText)}<br>
        Questions? <a href="mailto:${escapeHtml(brand.supportEmail)}" style="color:${MUTED}">${escapeHtml(brand.supportEmail)}</a><br>
        This is an automated message about your account. We never ask for your password or your two-factor codes by email.
      </td></tr>
    </table>
  </td></tr>
</table>
</body></html>`;
}

const p = (s: string) => `<p style="margin:0 0 14px">${s}</p>`;
const strong = (s: string) => `<strong style="color:#ffffff">${escapeHtml(s)}</strong>`;

export type MailKind =
  | 'VERIFY_EMAIL'
  | 'RESET_PASSWORD'
  | 'LOGIN_ALERT'
  | 'KYC_APPROVED'
  | 'KYC_REJECTED'
  | 'DEPOSIT_CONFIRMED'
  | 'WITHDRAWAL_APPROVED'
  | 'WITHDRAWAL_CONFIRM'
  | 'TWO_FACTOR_CHANGED'
  | 'ADMIN_MESSAGE'
  | 'SUPPORT_REPLY'
  | 'SMTP_TEST';

type Builder = (brand: BrandInfo, v: Record<string, string>) => MailContent;

export const TEMPLATES: Record<MailKind, Builder> = {
  VERIFY_EMAIL: (b, v) => ({
    subject: `${v.code} is your ${b.name} confirmation code`,
    preheader: `Your code expires in 10 minutes.`,
    html: layout(
      b,
      'Your code expires in 10 minutes.',
      p(`Welcome to ${strong(b.name)}. Confirm this address to finish setting up your account.`) +
        codeBlock(v.code ?? '', b.primaryColor) +
        p(`<span style="color:${MUTED}">The code expires in 10 minutes. If you did not create an account, ignore this message and nothing will happen.</span>`),
    ),
    text: `Welcome to ${b.name}.\n\nYour confirmation code is ${v.code}\n\nIt expires in 10 minutes. If you did not create an account, ignore this email.\n\n${b.footerText}`,
  }),

  RESET_PASSWORD: (b, v) => ({
    subject: `Reset your ${b.name} password`,
    preheader: 'This link works once and expires in 30 minutes.',
    html: layout(
      b,
      'This link works once and expires in 30 minutes.',
      p('Someone asked to reset the password on your account. If that was you, set a new one here.') +
        button(v.link ?? '#', 'Choose a new password', b.primaryColor) +
        p(`<span style="color:${MUTED}">The link works once and expires in 30 minutes. If you did not ask for this, ignore the message — your password has not changed.</span>`) +
        p(`<span style="color:${MUTED};font-size:11px">If the button does not work, paste this into your browser:<br><span style="word-break:break-all">${escapeHtml(v.link ?? '')}</span></span>`),
    ),
    text: `Reset your ${b.name} password\n\nOpen this link to set a new password:\n${v.link}\n\nIt works once and expires in 30 minutes. If you did not ask for this, ignore this email — your password has not changed.\n\n${b.footerText}`,
  }),

  LOGIN_ALERT: (b, v) => ({
    subject: `New sign-in to your ${b.name} account`,
    preheader: `${v.device ?? 'A device'} signed in.`,
    html: layout(
      b,
      `${v.device ?? 'A device'} signed in.`,
      p('Your account was just signed in to.') +
        facts([
          ['IP address', v.ip ?? 'unknown'],
          ['Device', v.device ?? 'unknown'],
        ]) +
        p(`<span style="color:${MUTED}">If this was you, nothing to do. If not, change your password and turn on two-factor authentication straight away.</span>`),
    ),
    text: `New sign-in to your ${b.name} account\n\nIP address: ${v.ip ?? 'unknown'}\nDevice: ${v.device ?? 'unknown'}\n\nIf this was not you, change your password and enable two-factor authentication.\n\n${b.footerText}`,
  }),

  KYC_APPROVED: (b) => ({
    subject: `Your ${b.name} identity check passed`,
    preheader: 'Deposits and trading are unlocked.',
    html: layout(
      b,
      'Deposits and trading are unlocked.',
      p('Your identity has been verified. Deposits and trading are unlocked on your account.') +
        button(b.appUrl, 'Open the exchange', b.primaryColor),
    ),
    text: `Your ${b.name} identity check passed.\n\nDeposits and trading are unlocked.\n${b.appUrl}\n\n${b.footerText}`,
  }),

  KYC_REJECTED: (b, v) => ({
    subject: `Your ${b.name} identity check needs attention`,
    preheader: 'We could not verify your documents.',
    html: layout(
      b,
      'We could not verify your documents.',
      p('We could not verify the documents you submitted.') +
        facts([['Reason', v.reason ?? 'Not specified']]) +
        (v.note ? p(escapeHtml(v.note)) : '') +
        p('You can submit a new application from your account at any time.') +
        button(b.appUrl, 'Try again', b.primaryColor),
    ),
    text: `Your ${b.name} identity check needs attention.\n\nReason: ${v.reason ?? 'Not specified'}\n${v.note ?? ''}\n\nYou can submit a new application at ${b.appUrl}\n\n${b.footerText}`,
  }),

  DEPOSIT_CONFIRMED: (b, v) => ({
    subject: `${v.amount} ${v.asset} credited to your ${b.name} account`,
    preheader: 'Your deposit has cleared.',
    html: layout(
      b,
      'Your deposit has cleared.',
      p('Your deposit has cleared and the balance is available.') +
        facts([
          ['Amount', `${v.amount ?? ''} ${v.asset ?? ''}`.trim()],
        ]) +
        button(b.appUrl, 'View balance', b.primaryColor),
    ),
    text: `${v.amount} ${v.asset} has been credited to your ${b.name} account.\n\n${b.appUrl}\n\n${b.footerText}`,
  }),

  WITHDRAWAL_APPROVED: (b, v) => ({
    subject: `Your ${b.name} withdrawal was approved`,
    preheader: `${v.amount} ${v.asset} is on its way.`,
    html: layout(
      b,
      `${v.amount} ${v.asset} is on its way.`,
      p('Your withdrawal has been approved and sent to the network.') +
        facts([['Amount', `${v.amount ?? ''} ${v.asset ?? ''}`.trim()]]),
    ),
    text: `Your ${b.name} withdrawal of ${v.amount} ${v.asset} was approved and sent.\n\n${b.footerText}`,
  }),

  WITHDRAWAL_CONFIRM: (b, v) => ({
    subject: `${v.code} confirms your ${b.name} withdrawal`,
    preheader: 'Confirm the withdrawal with this code.',
    html: layout(
      b,
      'Confirm the withdrawal with this code.',
      p('Confirm this withdrawal with the code below.') +
        facts([
          ['Amount', `${v.amount ?? ''} ${v.asset ?? ''}`.trim()],
          ['Destination', v.address ?? ''],
        ]) +
        codeBlock(v.code ?? '', b.primaryColor) +
        p(
          `<span style="color:#f05252"><strong>If you did not request this withdrawal, do not share this code.</strong> Change your password immediately — someone may have access to your account.</span>`,
        ),
    ),
    text: `Confirm your ${b.name} withdrawal\n\nAmount: ${v.amount} ${v.asset}\nDestination: ${v.address}\n\nConfirmation code: ${v.code}\n\nIf you did not request this withdrawal, do not share this code and change your password immediately.\n\n${b.footerText}`,
  }),

  TWO_FACTOR_CHANGED: (b) => ({
    subject: `Two-factor authentication changed on your ${b.name} account`,
    preheader: 'A security setting on your account changed.',
    html: layout(
      b,
      'A security setting on your account changed.',
      p('The two-factor authentication setting on your account was changed.') +
        p(`<span style="color:${MUTED}">If you did not do this, change your password immediately and contact support.</span>`),
    ),
    text: `Two-factor authentication on your ${b.name} account was changed.\n\nIf you did not do this, change your password immediately and contact ${b.supportEmail}.\n\n${b.footerText}`,
  }),

  ADMIN_MESSAGE: (b, v) => ({
    subject: `A message from ${b.name} support`,
    preheader: (v.body ?? '').slice(0, 90),
    html: layout(b, (v.body ?? '').slice(0, 90), p(escapeHtml(v.body ?? '').replace(/\n/g, '<br>'))),
    text: `${v.body ?? ''}\n\n${b.footerText}`,
  }),

  /**
   * An agent's answer to a trader who wrote in by email.
   *
   * The subject keeps the trader's own wording behind `Re:` so the reply lands
   * in the thread they started rather than as a stray message, and the agent's
   * name is shown because a reply from a person reads very differently from
   * one from a venue.
   */
  SUPPORT_REPLY: (b, v) => ({
    subject: v.subject ? `Re: ${v.subject}` : `A message from ${b.name} support`,
    preheader: (v.body ?? '').slice(0, 90),
    html: layout(
      b,
      (v.body ?? '').slice(0, 90),
      p(escapeHtml(v.body ?? '').replace(/\n/g, '<br>')) +
        (v.agent ? p(`— ${escapeHtml(v.agent)}, ${escapeHtml(b.name)} support`) : ''),
    ),
    text: `${v.body ?? ''}\n\n${v.agent ? `-- ${v.agent}, ${b.name} support\n\n` : ''}${b.footerText}`,
  }),

  SMTP_TEST: (b) => ({
    subject: `${b.name} SMTP test`,
    preheader: 'Delivery is working.',
    html: layout(
      b,
      'Delivery is working.',
      p('SMTP is configured correctly — this message was delivered through it.'),
    ),
    text: `SMTP is configured correctly for ${b.name}.\n\n${b.footerText}`,
  }),
};
