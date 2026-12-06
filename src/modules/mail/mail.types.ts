export interface PasswordResetEmailContext {
  name: string;
  resetUrl: string;
  expiryMinutes: number;
}

export interface SessionUpdateEmailContext {
  name: string;
  heading: string;
  message: string;
  topic: string;
  when: string;
}
