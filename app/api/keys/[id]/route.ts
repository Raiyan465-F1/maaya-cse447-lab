import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { publicKeyOf } from "@/lib/crypto/client";
import { findActiveKey } from "@/lib/keys/store";

/**
 * GET /api/keys/<user id>   a user's public key (ECC)
 * GET /api/keys/content     the shared public key for posts and comments (RSA)
 *
 * Key distribution: private keys are never returned, not even encrypted.
 */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const { id } = await params;
    const key = await findActiveKey(id);
    if (!key) return NextResponse.json({ error: "Key not found" }, { status: 404 });

    const { algorithm, version, public_key } = await publicKeyOf(key);
    return NextResponse.json({ id, algorithm, version, publicKey: public_key });
  } catch (err) {
    console.error("Public key error:", err);
    return NextResponse.json({ error: "Failed to load the key" }, { status: 500 });
  }
}
