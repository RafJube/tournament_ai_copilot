"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { safeNextPath } from "@/lib/auth/redirect";
import { getI18n } from "@/lib/i18n/server";
import { createClient } from "@/lib/supabase/server";

export type AuthFormState = { error?: string; message?: string };

const loginSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(200),
});

const signupSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(8).max(200),
  displayName: z.string().trim().min(1).max(80),
});

export async function login(_prev: AuthFormState, formData: FormData): Promise<AuthFormState> {
  const { t } = await getI18n();
  const parsed = loginSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  });
  if (!parsed.success) return { error: t.auth.invalidCredentials };

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword(parsed.data);
  // Same message for every failure: do not reveal whether the account exists.
  if (error) return { error: t.auth.invalidCredentials };

  redirect(safeNextPath(String(formData.get("next") ?? "")));
}

export async function signup(_prev: AuthFormState, formData: FormData): Promise<AuthFormState> {
  const { t } = await getI18n();
  const parsed = signupSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
    displayName: formData.get("displayName"),
  });
  if (!parsed.success) return { error: t.auth.invalidInput };

  // where to go after signup (e.g. "create a tournament"); validated against open redirects
  const next = safeNextPath(String(formData.get("next") ?? ""));
  const origin = (await headers()).get("origin");
  const supabase = await createClient();
  const { data, error } = await supabase.auth.signUp({
    email: parsed.data.email,
    password: parsed.data.password,
    options: {
      data: { display_name: parsed.data.displayName },
      ...(origin ? { emailRedirectTo: `${origin}/auth/callback?next=${encodeURIComponent(next)}` } : {}),
    },
  });
  if (error) return { error: t.auth.signupFailed };

  // With e-mail confirmation enabled there is no session yet.
  if (!data.session) return { message: t.auth.checkEmail };
  redirect(next);
}

export async function logout() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}

const forgotSchema = z.object({ email: z.string().trim().email().max(254) });
const resetSchema = z.object({ password: z.string().min(8).max(200), confirm: z.string().max(200) });

// "Forgot password": sends the reset link. The answer is the SAME whether the account exists or not (nothing is revealed).
export async function requestPasswordReset(_prev: AuthFormState, formData: FormData): Promise<AuthFormState> {
  const { t } = await getI18n();
  const parsed = forgotSchema.safeParse({ email: formData.get("email") });
  if (!parsed.success) return { error: t.auth.invalidEmail };
  const origin = (await headers()).get("origin");
  const supabase = await createClient();
  await supabase.auth.resetPasswordForEmail(parsed.data.email, origin ? { redirectTo: `${origin}/auth/callback?next=${encodeURIComponent("/reset-password")}` } : undefined);
  return { message: t.auth.resetSent };
}

// The link of the e-mail opens a session (auth/callback), then the new password is set for that session.
export async function updatePassword(_prev: AuthFormState, formData: FormData): Promise<AuthFormState> {
  const { t } = await getI18n();
  const parsed = resetSchema.safeParse({ password: formData.get("password"), confirm: formData.get("confirm") });
  if (!parsed.success) return { error: t.auth.invalidInput };
  if (parsed.data.password !== parsed.data.confirm) return { error: t.auth.passwordMismatch };
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) return { error: t.auth.resetExpired };
  const { error } = await supabase.auth.updateUser({ password: parsed.data.password });
  if (error) return { error: t.auth.resetFailed };
  redirect("/dashboard");
}
