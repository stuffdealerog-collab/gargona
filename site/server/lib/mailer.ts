/**
 * Outgoing email for magic links. With SMTP_URL set it uses nodemailer; otherwise (development)
 * it prints the message, including the link, to the server console.
 */
import type { Logger } from "./log.ts";

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
}

export interface Mailer {
  readonly mode: "smtp" | "console";
  send(msg: MailMessage): Promise<void>;
}

export function createConsoleMailer(log: Logger, print: (s: string) => void = (s) => console.log(s)): Mailer {
  return {
    mode: "console",
    async send(msg) {
      log.info("Email (console mode, not sent)", { to: msg.to, subject: msg.subject });
      print(`\n──── email to ${msg.to} ────\n${msg.subject}\n\n${msg.text}\n────────────────────────────\n`);
    },
  };
}

export async function createSmtpMailer(smtpUrl: string, from: string, log: Logger): Promise<Mailer> {
  const nodemailer = await import("nodemailer");
  const transport = nodemailer.createTransport(smtpUrl);
  return {
    mode: "smtp",
    async send(msg) {
      await transport.sendMail({ from, to: msg.to, subject: msg.subject, text: msg.text });
      log.info("Email sent", { to: msg.to.replace(/^(.).*@/, "$1***@"), subject: msg.subject });
    },
  };
}
