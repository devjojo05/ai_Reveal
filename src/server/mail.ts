import nodemailer, { type Transporter } from "nodemailer";
import { db } from "./db";
import { env, isProduction, smtpConfigured } from "./env";

let transporter: Transporter | null = null;

function getTransporter(): Transporter {
  const e = env();
  transporter ??= nodemailer.createTransport({
    host: e.SMTP_HOST,
    port: e.SMTP_PORT,
    secure: e.SMTP_PORT === 465,
    auth: e.SMTP_USER ? { user: e.SMTP_USER, pass: e.SMTP_PASSWORD } : undefined,
  });
  return transporter;
}

export interface Email {
  to: string;
  subject: string;
  text: string;
}

export async function sendEmail(email: Email): Promise<{ delivered: boolean }> {
  const keepBody = !isProduction();

  if (!smtpConfigured()) {
    await db.emailMessage.create({
      data: {
        to: email.to,
        subject: email.subject,
        body: keepBody ? email.text : null,
        status: "NOT_CONFIGURED",
        error: "SMTP non configuré",
      },
    });
    if (env().NODE_ENV === "development") {
      console.info(`\n[e-mail non envoyé — SMTP non configuré] → ${email.to}\n${email.subject}\n${email.text}\n`);
    } else if (isProduction()) {
      console.error(`[mail] SMTP non configuré : e-mail « ${email.subject} » non envoyé.`);
    }
    return { delivered: false };
  }

  try {
    await getTransporter().sendMail({ from: env().EMAIL_FROM, to: email.to, subject: email.subject, text: email.text });
    await db.emailMessage.create({
      data: { to: email.to, subject: email.subject, body: keepBody ? email.text : null, status: "SENT" },
    });
    return { delivered: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("[mail] échec d'envoi", message);
    await db.emailMessage.create({
      data: { to: email.to, subject: email.subject, status: "FAILED", error: message.slice(0, 500) },
    });
    return { delivered: false };
  }
}
