import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { LoginResponse, LogoutResponse } from "@workspace/api-zod";

const COOKIE_NAME = "credential_session";
const SESSION_TTL_SECONDS = 12 * 60 * 60;
const MAX_LOGIN_ATTEMPTS = 5;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const loginAttempts = new Map<string, { count: number; startedAt: number }>();

function sessionSecret(): string {
  const configured = process.env.SESSION_SECRET;
  if (!configured && process.env.NODE_ENV === "production") {
    throw new Error("SESSION_SECRET must be set in production");
  }
  return configured ?? "development-only-change-before-deploy";
}

function makeSignature(expiration: string): string {
  return createHmac("sha256", sessionSecret()).update(expiration).digest("hex");
}

function getCookie(req: Request, name: string): string | undefined {
  const cookieHeader = req.headers.cookie;
  if (!cookieHeader) return undefined;
  const pair = cookieHeader
    .split(";")
    .map((value) => value.trim())
    .find((value) => value.startsWith(`${name}=`));
  return pair?.slice(name.length + 1);
}

export function isAuthenticated(req: Request): boolean {
  const token = getCookie(req, COOKIE_NAME);
  if (!token) return false;
  const [expiration, signature] = token.split(".");
  if (!expiration || !signature || Number(expiration) <= Math.floor(Date.now() / 1000)) {
    return false;
  }
  const expected = Buffer.from(makeSignature(expiration), "hex");
  const received = Buffer.from(signature, "hex");
  return (
    expected.length === received.length && timingSafeEqual(expected, received)
  );
}

function passwordMatches(candidate: string, configured: string): boolean {
  const candidateHash = createHash("sha256").update(candidate).digest();
  const configuredHash = createHash("sha256").update(configured).digest();
  return timingSafeEqual(candidateHash, configuredHash);
}

function clientKey(req: Request): string {
  return req.ip || req.socket.remoteAddress || "unknown";
}

export function login(req: Request, res: Response): void {
  const configuredPassword = process.env.ADMIN_PASSWORD;
  if (!configuredPassword) {
    res.status(503).json({ error: "Administrator password is not configured" });
    return;
  }

  const now = Date.now();
  const key = clientKey(req);
  const attempt = loginAttempts.get(key);
  if (attempt && now - attempt.startedAt < LOGIN_WINDOW_MS && attempt.count >= MAX_LOGIN_ATTEMPTS) {
    res.status(429).json({ error: "Too many attempts. Try again later." });
    return;
  }

  const { password } = req.body as { password?: unknown };
  if (typeof password !== "string" || !passwordMatches(password, configuredPassword)) {
    const next = !attempt || now - attempt.startedAt >= LOGIN_WINDOW_MS
      ? { count: 1, startedAt: now }
      : { ...attempt, count: attempt.count + 1 };
    loginAttempts.set(key, next);
    res.status(401).json({ error: "Incorrect password" });
    return;
  }

  loginAttempts.delete(key);
  const expiration = String(Math.floor(now / 1000) + SESSION_TTL_SECONDS);
  const token = `${expiration}.${makeSignature(expiration)}`;
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "strict",
    secure: req.secure,
    maxAge: SESSION_TTL_SECONDS * 1000,
    path: "/api",
  });
  res.json(LoginResponse.parse({ authenticated: true }));
}

export function logout(_req: Request, res: Response): void {
  res.clearCookie(COOKIE_NAME, { httpOnly: true, sameSite: "strict", path: "/api" });
  res.json(LogoutResponse.parse({ authenticated: false }));
}

export function requireAdmin(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  if (!isAuthenticated(req)) {
    res.status(401).json({ error: "Administrator sign-in required" });
    return;
  }
  next();
}
