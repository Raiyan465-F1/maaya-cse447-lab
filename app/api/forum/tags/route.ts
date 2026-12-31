import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { openAll } from "@/lib/private-data";
import { db } from "@/src/db";
import { comments, commentVotes, forumPosts, forumPostVotes } from "@/src/schema/forum";

type TagSortMode = "usage" | "popular";

function parseSort(value: string | null): TagSortMode {
  return value === "popular" ? "popular" : "usage";
}

function parseLimit(value: string | null) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return 100;
  return Math.max(1, Math.min(250, Math.floor(parsed)));
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const sort = parseSort(searchParams.get("sort"));
  const limit = parseLimit(searchParams.get("limit"));

  try {
    const [posts, postVotes, activeComments, votesOnComments] = await Promise.all([
      db
        .select()
        .from(forumPosts)
        .where(eq(forumPosts.status, "active"))
        .then((rows) => openAll("forumPosts", rows)),
      db.select({ postId: forumPostVotes.postId }).from(forumPostVotes),
      db.select({ postId: comments.postId }).from(comments).where(eq(comments.status, "active")),
      db
        .select({ postId: comments.postId })
        .from(commentVotes)
        .innerJoin(comments, eq(comments.id, commentVotes.commentId))
        .where(eq(comments.status, "active")),
    ]);

    const interactions = new Map<number, number>();
    for (const { postId } of [...postVotes, ...activeComments, ...votesOnComments]) {
      interactions.set(postId, (interactions.get(postId) ?? 0) + 1);
    }

    // Tags are encrypted, so the database cannot count them.
    const counts = new Map<string, { tag: string; usageCount: number; interactionCount: number }>();
    for (const post of posts) {
      for (const tag of post.tags ?? []) {
        const count = counts.get(tag) ?? { tag, usageCount: 0, interactionCount: 0 };
        count.usageCount += 1;
        count.interactionCount += interactions.get(post.id) ?? 0;
        counts.set(tag, count);
      }
    }

    const sortBy = sort === "popular" ? "interactionCount" : "usageCount";
    const tags = [...counts.values()]
      .filter((count) => count.tag)
      .sort((a, b) => b[sortBy] - a[sortBy] || a.tag.localeCompare(b.tag))
      .slice(0, limit);

    return NextResponse.json({ sort, tags });
  } catch (error) {
    console.error("Forum tags GET error:", error);
    return NextResponse.json({ error: "Failed to load tags." }, { status: 500 });
  }
}

