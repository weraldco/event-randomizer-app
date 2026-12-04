import { Resend } from "resend";
import { env } from "@/env";

export type EmailMessage = {
  to: string;
  subject: string;
  text: string;
  html?: string;
};

export type EmailSender = (message: EmailMessage) => Promise<void>;

/**
 * Emails "sent" while no RESEND_API_KEY is configured (development and tests).
 * Tests read this to grab magic links. Never populated in production.
 */
export const devOutbox: EmailMessage[] = [];

export function createEmailSender(config: {
  apiKey: string | undefined;
  from: string;
  nodeEnv: "development" | "test" | "production";
}): EmailSender {
  if (!config.apiKey) {
    return async (message) => {
      if (config.nodeEnv === "production") {
        // Never pretend an email went out in production.
        throw new Error("Email is not configured: RESEND_API_KEY is missing");
      }
      devOutbox.push(message);
      if (devOutbox.length > 50) devOutbox.shift();
      if (config.nodeEnv === "development") {
        console.info(`\n[email:dev] To: ${message.to}\nSubject: ${message.subject}\n\n${message.text}\n`);
      }
    };
  }

  const resend = new Resend(config.apiKey);
  return async (message) => {
    const { error } = await resend.emails.send({
      from: config.from,
      to: message.to,
      subject: message.subject,
      text: message.text,
      html: message.html,
    });
    if (error) {
      // Do not include the recipient or body in logs.
      throw new Error(`Email delivery failed: ${error.name}`);
    }
  };
}

export const sendEmail: EmailSender = createEmailSender({
  apiKey: env.RESEND_API_KEY,
  from: env.EMAIL_FROM,
  nodeEnv: env.NODE_ENV,
});
