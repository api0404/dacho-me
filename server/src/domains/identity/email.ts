import { adminEmail, emailTransport, mailgun } from "../../shared/config.js";

export const sentEmails: { to: string; subject: string; text: string }[] = [];
const send = async (
  to: string,
  subject: string,
  text: string,
  replyTo?: string,
) => {
  if (emailTransport === "test") {
    sentEmails.push({ to, subject, text });
    return;
  }
  if (!mailgun.apiKey || !mailgun.domain || !mailgun.from)
    throw new Error("Mailgun API delivery is not configured.");
  const form = new FormData();
  form.set("from", mailgun.from);
  form.set("to", to);
  form.set("subject", subject);
  form.set("text", text);
  if (replyTo) form.set("h:Reply-To", replyTo);
  form.set("o:require-tls", "yes");
  const response = await fetch(
    `${mailgun.baseUrl}/v3/${encodeURIComponent(mailgun.domain)}/messages`,
    {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(`api:${mailgun.apiKey}`).toString("base64")}`,
      },
      body: form,
      signal: AbortSignal.timeout(15000),
    },
  );
  if (!response.ok)
    throw new Error(`Mailgun rejected email delivery (${response.status}).`);
  await response.json();
};

export const sendVerification = ({
  user,
  url,
}: {
  user: { email: string };
  url: string;
}) =>
  send(
    user.email,
    "Verify your dacho.me email",
    `Verify your email address by opening this link:\n\n${url}\n\nThis link expires in one hour.`,
  );

export const sendPasswordReset = ({
  user,
  url,
}: {
  user: { email: string };
  url: string;
}) =>
  send(
    user.email,
    "Reset your dacho.me password",
    `Reset your password by opening this link:\n\n${url}\n\nThis link expires in one hour. If you did not request this, ignore this email.`,
  );

export const sendChangeEmailConfirmation = ({
  user,
  newEmail,
  url,
}: {
  user: { email: string };
  newEmail: string;
  url: string;
}) =>
  send(
    user.email,
    "Approve your dacho.me email change",
    `You requested to change your dacho.me email address to ${newEmail}. Approve the change using this link:\n\n${url}\n\nIf you did not request this, ignore this email.`,
  );

export const sendSupportRequest = (
  replyTo: string,
  topic: string,
  message: string,
) => {
  if (!adminEmail) throw new Error("Support email is not configured.");
  return send(
    adminEmail,
    "dacho.me support · " + topic,
    "Reply address: " + replyTo + "\n\n" + message,
    replyTo,
  );
};
