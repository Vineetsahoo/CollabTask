import nodemailer from 'nodemailer'
import type { Env } from './env.ts'

export type SendEmail = (mail: { to: string; subject: string; text: string }) => Promise<void>

/** Undefined when no email service is set up. Features that need email are then hidden. */
export function createMailer(env: Env): SendEmail | undefined {
  if (!env.SMTP_URL || !env.EMAIL_FROM) return undefined
  const transport = nodemailer.createTransport(env.SMTP_URL)
  return async (mail) => {
    await transport.sendMail({ from: env.EMAIL_FROM, ...mail })
  }
}
