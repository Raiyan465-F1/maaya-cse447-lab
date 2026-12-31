import type { NextAuthOptions } from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";
import { compare } from "bcryptjs";
import type { UserRole } from "@/src/schema/enums";
import { liftExpiredRestriction } from "@/lib/account-restrictions";
import {
  SESSION_MAX_AGE,
  endSession,
  loadSessionUser,
  readCookie,
  signCookie,
  startSession,
} from "@/lib/session";
import { checkCode } from "@/lib/two-step";
import { findUserByEmail, openAccount } from "@/lib/users";

declare module "next-auth" {
  interface User {
    id: string;
    name: string | null;
    email: string;
    role: UserRole;
    accountStatus: string | null;
    restrictionEndsAt?: string | null;
    /** Set only inside authorize when login must be blocked; stripped before session */
    loginBlocked?: boolean;
  }

  interface Session {
    user: User & {
      id: string;
      name: string | null;
      role: UserRole;
      accountStatus: string | null;
      restrictionEndsAt: string | null;
    };
  }
}

declare module "next-auth/jwt" {
  /** Only the two ids are in the cookie. The rest is loaded on each request. */
  interface JWT {
    id: string;
    sessionId: string;
    role?: UserRole;
    accountStatus?: string | null;
    restrictionEndsAt?: string | null;
  }
}

export const authOptions: NextAuthOptions = {
  providers: [
    CredentialsProvider({
      name: "credentials",
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
        code: { label: "Two-step code", type: "text" },
      },
      async authorize(credentials) {
        if (!credentials?.email || !credentials?.password) return null;

        const row = await findUserByEmail(credentials.email);
        if (!row) return null;

        const valid = await compare(credentials.password, row.passwordHash);
        if (!valid) return null;

        const account = await openAccount(row);
        if (!account) return null;

        // The login page shows a message for each of these errors. There is no session yet.
        if (account.totpEnabled) {
          if (!credentials.code) throw new Error("CODE_REQUIRED");
          const result = await checkCode(account, credentials.code);
          if (result !== "ok") throw new Error(result === "locked" ? "CODE_LOCKED" : "CODE_WRONG");
        }
        const user = await liftExpiredRestriction(account);

        return {
          id: user.id,
          name: user.name,
          email: user.email ?? "",
          role: user.role,
          accountStatus: user.accountStatus,
          restrictionEndsAt: user.restrictionEndsAt?.toISOString() ?? null,
          loginBlocked: user.accountStatus === "banned",
        };
      },
    }),
  ],
  callbacks: {
    async signIn({ user }) {
      if (user && "loginBlocked" in user && user.loginBlocked) {
        const ends =
          user.restrictionEndsAt && typeof user.restrictionEndsAt === "string"
            ? user.restrictionEndsAt
            : "";
        const qs = ends
          ? `?error=banned&ends=${encodeURIComponent(ends)}`
          : "?error=banned";
        return `/login${qs}`;
      }
      return true;
    },
    async jwt({ token, user }) {
      if (!user) return token;
      return { id: user.id, sessionId: await startSession(user.id) };
    },
    async session({ session, token }) {
      session.user = {
        id: token.id,
        name: token.name ?? null,
        email: token.email ?? "",
        role: token.role!,
        accountStatus: token.accountStatus ?? null,
        restrictionEndsAt: token.restrictionEndsAt ?? null,
      };
      return session;
    },
  },
  events: {
    async signOut({ token }) {
      if (token) await endSession(token.sessionId);
    },
  },
  session: {
    strategy: "jwt",
    maxAge: SESSION_MAX_AGE / 1000,
  },
  // Replaces NextAuth's own encode and decode, which use AES.
  jwt: {
    encode({ token, secret }) {
      return signCookie({ sessionId: token!.sessionId, userId: token!.id }, secret);
    },
    async decode({ token, secret }) {
      const ids = token ? readCookie(token, secret) : null;
      const user = ids && (await loadSessionUser(ids));
      if (!user) return null;
      return {
        id: user.id,
        sessionId: ids.sessionId,
        name: user.name,
        email: user.email,
        role: user.role,
        accountStatus: user.accountStatus,
        restrictionEndsAt: user.restrictionEndsAt?.toISOString() ?? null,
      };
    },
  },
  pages: {
    signIn: "/login",
  },
  secret: process.env.NEXTAUTH_SECRET,
};
