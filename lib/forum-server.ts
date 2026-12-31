import { createHmac } from "node:crypto";
import { and, desc, eq, inArray, isNotNull } from "drizzle-orm";
import { getUsers, openAll, openRow, sealRows } from "@/lib/private-data";
import { db } from "@/src/db";
import { comments, commentVotes, forumPostMedia, forumPosts, forumPostVotes } from "@/src/schema/forum";
import { reports } from "@/src/schema/reports";
import { users } from "@/src/schema/users";
import type { ForumAuthorTag, ForumCommentRecord, ForumMediaInput, ForumResponse, ForumVoteSnapshot } from "@/lib/forum-types";
import { FORUM_MEDIA_LIMIT, FORUM_TAG_LIMIT } from "@/lib/forum-types";
import type { ContentStatus, UserRole, VoteType } from "@/src/schema/enums";

function toIsoString(value: Date | string | null | undefined) {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string") return new Date(value).toISOString();
  return new Date().toISOString();
}

function toAuthorTag(role: UserRole | null | undefined): ForumAuthorTag {
  if (role === "admin") return "Admin";
  if (role === "doctor") return "Doctor";
  return "User";
}

function commentTreeHasDoctorReply(items: ForumCommentRecord[]): boolean {
  for (const item of items) {
    if (item.author.tag === "Doctor") return true;
    if (commentTreeHasDoctorReply(item.replies)) return true;
  }
  return false;
}

function buildAnonymousAlias(seed: string) {
  const adjectives = ["Quiet", "Gentle", "Brave", "Silver", "Kind", "Calm", "Bright", "Soft"];
  const nouns = ["Willow", "Bloom", "River", "Orchid", "Comet", "Meadow", "Lantern", "Star"];

  let hash = 0;
  for (let index = 0; index < seed.length; index += 1) {
    hash = (hash * 31 + seed.charCodeAt(index)) >>> 0;
  }

  const adjective = adjectives[hash % adjectives.length];
  const noun = nouns[(hash >>> 3) % nouns.length];
  const suffix = String((hash % 900) + 100);

  return `${adjective} ${noun} ${suffix}`;
}

export function buildAnonymousOwnerHash(userId: string) {
  const secret = process.env.NEXTAUTH_SECRET ?? "maaya-forum-anonymous";
  return createHmac("sha256", secret).update(userId).digest("hex");
}

function sanitizeTags(tags: unknown): string[] {
  if (!Array.isArray(tags)) return [];

  const values = tags
    .map((tag) => (typeof tag === "string" ? tag.trim().toLowerCase() : ""))
    .filter(Boolean);

  return [...new Set(values)].slice(0, FORUM_TAG_LIMIT);
}

export function sanitizeMedia(media: unknown): ForumMediaInput[] {
  if (!Array.isArray(media)) return [];

  return media
    .map((item) => {
      if (!item || typeof item !== "object") return null;

      const kind = "kind" in item && (item.kind === "image" || item.kind === "video") ? item.kind : null;
      const url = "url" in item && typeof item.url === "string" ? item.url.trim() : "";

      if (!kind || !url) return null;

      try {
        const parsed = new URL(url);
        if (!["http:", "https:"].includes(parsed.protocol)) return null;
      } catch {
        return null;
      }

      return { kind, url };
    })
    .filter((item): item is ForumMediaInput => item !== null)
    .slice(0, FORUM_MEDIA_LIMIT);
}

export function canManageContent(
  viewerId: string | null,
  viewerRole: string | null,
  authorId: string | null,
  anonymousOwnerHash?: string | null
) {
  if (viewerRole === "admin") return true;
  if (!viewerId) return false;
  if (authorId) return viewerId === authorId;
  if (anonymousOwnerHash) return buildAnonymousOwnerHash(viewerId) === anonymousOwnerHash;
  return false;
}

export function canAccessModeratedContent(viewerRole: string | null, status: ContentStatus | null | undefined) {
  return viewerRole === "admin" || !status || status === "active";
}

export async function getForumSnapshot(viewerId: string | null, viewerRole: string | null): Promise<ForumResponse> {
  const [viewerState] = viewerId
    ? await db
        .select({
          accountStatus: users.accountStatus,
          restrictionEndsAt: users.restrictionEndsAt,
        })
        .from(users)
        .where(eq(users.id, viewerId))
        .limit(1)
    : [null];

  const posts = await openAll(
    "forumPosts",
    await db
      .select()
      .from(forumPosts)
      .where(viewerRole === "admin" ? undefined : eq(forumPosts.status, "active"))
      .orderBy(desc(forumPosts.createdAt)),
  );

  const postIds = posts.map((post) => post.id);

  const [mediaRows, postVoteRows, commentRows] = postIds.length
    ? await Promise.all([
        db
          .select()
          .from(forumPostMedia)
          .where(inArray(forumPostMedia.postId, postIds))
          .then((rows) => openAll("forumPostMedia", rows)),
        db.select().from(forumPostVotes).where(inArray(forumPostVotes.postId, postIds)),
        db
          .select()
          .from(comments)
          .where(
            and(
              inArray(comments.postId, postIds),
              viewerRole === "admin" ? undefined : eq(comments.status, "active"),
            ),
          )
          .then((rows) => openAll("comments", rows)),
      ])
    : [[], [], []];

  const commentIds = commentRows.map((comment) => comment.id);

  const commentVoteRows = commentIds.length
    ? await db.select().from(commentVotes).where(inArray(commentVotes.commentId, commentIds))
    : [];

  const reportedPostIds =
    viewerRole === "admin" && postIds.length
      ? new Set(
          (
            await db
              .select({ postId: reports.postId })
              .from(reports)
              .where(and(inArray(reports.postId, postIds), isNotNull(reports.postId)))
          ).map((row) => row.postId as number)
        )
      : new Set<number>();

  // Admins can see who wrote an anonymous post if it was reported.
  const isResolvable = (post: (typeof posts)[number]) =>
    post.isAnonymous && reportedPostIds.has(post.id);
  const userIdByHash = new Map(
    posts.some((post) => isResolvable(post) && !post.authorId)
      ? (await db.select({ id: users.id }).from(users)).map(
          ({ id }) => [buildAnonymousOwnerHash(id), id] as const,
        )
      : [],
  );
  const realAuthorIdOf = (post: (typeof posts)[number]) =>
    isResolvable(post) ? (post.authorId ?? userIdByHash.get(post.anonymousOwnerHash ?? "")) : null;

  // Only the authors on this page are decrypted.
  const authors = await getUsers([
    ...posts.flatMap((post) => [post.authorId, realAuthorIdOf(post)]),
    ...commentRows.map((comment) => comment.authorId),
  ]);

  const postMediaMap = new Map<number, ForumResponse["posts"][number]["media"]>();
  for (const media of mediaRows) {
    const current = postMediaMap.get(media.postId) ?? [];
    current.push({ id: media.id, kind: media.kind, url: media.url ?? "" });
    postMediaMap.set(media.postId, current);
  }

  const postUpvoteCountMap = new Map<number, number>();
  const postDownvoteCountMap = new Map<number, number>();
  const viewerPostUpvotes = new Set<number>();
  const viewerPostDownvotes = new Set<number>();
  for (const vote of postVoteRows) {
    if (vote.voteType === "downvote") {
      postDownvoteCountMap.set(vote.postId, (postDownvoteCountMap.get(vote.postId) ?? 0) + 1);
      if (viewerId && vote.userId === viewerId) {
        viewerPostDownvotes.add(vote.postId);
      }
      continue;
    }

    postUpvoteCountMap.set(vote.postId, (postUpvoteCountMap.get(vote.postId) ?? 0) + 1);
    if (viewerId && vote.userId === viewerId) {
      viewerPostUpvotes.add(vote.postId);
    }
  }

  const commentUpvoteCountMap = new Map<number, number>();
  const commentDownvoteCountMap = new Map<number, number>();
  const viewerCommentUpvotes = new Set<number>();
  const viewerCommentDownvotes = new Set<number>();
  for (const vote of commentVoteRows) {
    if (vote.voteType === "downvote") {
      commentDownvoteCountMap.set(vote.commentId, (commentDownvoteCountMap.get(vote.commentId) ?? 0) + 1);
      if (viewerId && vote.userId === viewerId) {
        viewerCommentDownvotes.add(vote.commentId);
      }
      continue;
    }

    commentUpvoteCountMap.set(vote.commentId, (commentUpvoteCountMap.get(vote.commentId) ?? 0) + 1);
    if (viewerId && vote.userId === viewerId) {
      viewerCommentUpvotes.add(vote.commentId);
    }
  }

  const commentTreeMap = new Map<number, ForumCommentRecord>();
  const commentsByPostId = new Map<number, ForumCommentRecord[]>();

  for (const comment of commentRows) {
    const normalized: ForumCommentRecord = {
      id: comment.id,
      postId: comment.postId,
      parentCommentId: comment.parentCommentId,
      content: comment.content ?? "",
      createdAt: toIsoString(comment.createdAt),
      updatedAt: toIsoString(comment.updatedAt),
      author: {
        id: comment.authorId,
        email: authors.get(comment.authorId)?.email ?? "Unknown user",
        tag: toAuthorTag(authors.get(comment.authorId)?.role),
      },
      upvotes: commentUpvoteCountMap.get(comment.id) ?? 0,
      downvotes: commentDownvoteCountMap.get(comment.id) ?? 0,
      viewerHasUpvoted: viewerCommentUpvotes.has(comment.id),
      viewerHasDownvoted: viewerCommentDownvotes.has(comment.id),
      canManage: canManageContent(viewerId, viewerRole, comment.authorId),
      replies: [],
    };

    commentTreeMap.set(normalized.id, normalized);
  }

  for (const comment of commentTreeMap.values()) {
    if (comment.parentCommentId) {
      const parent = commentTreeMap.get(comment.parentCommentId);
      if (parent) {
        parent.replies.push(comment);
        continue;
      }
    }

    const current = commentsByPostId.get(comment.postId) ?? [];
    current.push(comment);
    commentsByPostId.set(comment.postId, current);
  }

  const sortComments = (items: ForumCommentRecord[]) => {
    items.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
    for (const item of items) sortComments(item.replies);
  };

  for (const list of commentsByPostId.values()) sortComments(list);

  return {
    viewer: {
      isAuthenticated: Boolean(viewerId),
      id: viewerId,
      role: viewerRole,
      tag: viewerRole ? toAuthorTag(viewerRole as UserRole) : null,
      accountStatus: viewerState?.accountStatus ?? null,
      restrictionEndsAt: viewerState?.restrictionEndsAt
        ? toIsoString(viewerState.restrictionEndsAt)
        : null,
    },
    posts: posts.map((post) => {
      const author = authors.get(post.authorId ?? "");
      const resolvedAnonymousAuthor = authors.get(realAuthorIdOf(post) ?? "");

      const threadComments = commentsByPostId.get(post.id) ?? [];

      return {
        id: post.id,
        title: post.title ?? "",
        content: post.content ?? "",
        tags: sanitizeTags(post.tags ?? []),
        isAnonymous: Boolean(post.isAnonymous),
        createdAt: toIsoString(post.createdAt),
        updatedAt: toIsoString(post.updatedAt),
        hasDoctorReply: commentTreeHasDoctorReply(threadComments),
        author: {
          id: post.isAnonymous || !post.authorId ? `anonymous-${post.id}` : post.authorId,
          email: post.isAnonymous
            ? buildAnonymousAlias(`${post.id}-${post.anonymousOwnerHash ?? "anon"}`)
            : (author?.email ?? "Unknown user"),
          tag: toAuthorTag(author?.role),
        },
        realAuthor: resolvedAnonymousAuthor
          ? {
              id: resolvedAnonymousAuthor.id,
              email: resolvedAnonymousAuthor.email ?? "",
              tag: toAuthorTag(resolvedAnonymousAuthor.role),
            }
          : null,
        media: postMediaMap.get(post.id) ?? [],
        upvotes: postUpvoteCountMap.get(post.id) ?? 0,
        downvotes: postDownvoteCountMap.get(post.id) ?? 0,
        viewerHasUpvoted: viewerPostUpvotes.has(post.id),
        viewerHasDownvoted: viewerPostDownvotes.has(post.id),
        canManage: canManageContent(viewerId, viewerRole, post.authorId, post.anonymousOwnerHash),
        comments: threadComments,
      };
    }),
  };
}

/** The decrypted post, or null if it does not exist or was tampered with. */
export async function ensurePostExists(postId: number) {
  const [post] = await db.select().from(forumPosts).where(eq(forumPosts.id, postId)).limit(1);
  return post ? openRow("forumPosts", post) : null;
}

/** The decrypted comment, or null if it does not exist or was tampered with. */
export async function ensureCommentExists(commentId: number) {
  const [comment] = await db.select().from(comments).where(eq(comments.id, commentId)).limit(1);
  return comment ? openRow("comments", comment) : null;
}

export async function replacePostMedia(postId: number, media: ForumMediaInput[]) {
  const rows = await sealRows(
    "forumPostMedia",
    media.map((item) => ({ postId, kind: item.kind, url: item.url })),
  );

  await db.delete(forumPostMedia).where(eq(forumPostMedia.postId, postId));
  if (rows.length) await db.insert(forumPostMedia).values(rows);
}

export async function toggleVoteForPost(postId: number, userId: string, voteType: VoteType) {
  const [existing] = await db
    .select()
    .from(forumPostVotes)
    .where(and(eq(forumPostVotes.postId, postId), eq(forumPostVotes.userId, userId)))
    .limit(1);

  if (existing) {
    if (existing.voteType === voteType) {
      await db.delete(forumPostVotes).where(and(eq(forumPostVotes.postId, postId), eq(forumPostVotes.userId, userId)));
      return false;
    }

    await db
      .update(forumPostVotes)
      .set({
        voteType,
        createdAt: new Date(),
      })
      .where(and(eq(forumPostVotes.postId, postId), eq(forumPostVotes.userId, userId)));

    return true;
  }

  await db.insert(forumPostVotes).values({
    postId,
    userId,
    voteType,
  });

  return true;
}

export async function toggleVoteForComment(commentId: number, userId: string, voteType: VoteType) {
  const [existing] = await db
    .select()
    .from(commentVotes)
    .where(and(eq(commentVotes.commentId, commentId), eq(commentVotes.userId, userId)))
    .limit(1);

  if (existing) {
    if (existing.voteType === voteType) {
      await db.delete(commentVotes).where(and(eq(commentVotes.commentId, commentId), eq(commentVotes.userId, userId)));
      return false;
    }

    await db
      .update(commentVotes)
      .set({
        voteType,
        createdAt: new Date(),
      })
      .where(and(eq(commentVotes.commentId, commentId), eq(commentVotes.userId, userId)));

    return true;
  }

  await db.insert(commentVotes).values({
    commentId,
    userId,
    voteType,
  });

  return true;
}

export async function getPostVoteSnapshot(postId: number, viewerId: string): Promise<ForumVoteSnapshot> {
  const votes = await db
    .select({
      userId: forumPostVotes.userId,
      voteType: forumPostVotes.voteType,
    })
    .from(forumPostVotes)
    .where(eq(forumPostVotes.postId, postId));

  const upvotes = votes.filter((vote) => vote.voteType === "upvote").length;
  const downvotes = votes.filter((vote) => vote.voteType === "downvote").length;

  return {
    target: "post",
    id: postId,
    upvotes,
    downvotes,
    viewerHasUpvoted: votes.some((vote) => vote.userId === viewerId && vote.voteType === "upvote"),
    viewerHasDownvoted: votes.some((vote) => vote.userId === viewerId && vote.voteType === "downvote"),
  };
}

export async function getCommentVoteSnapshot(commentId: number, viewerId: string): Promise<ForumVoteSnapshot> {
  const votes = await db
    .select({
      userId: commentVotes.userId,
      voteType: commentVotes.voteType,
    })
    .from(commentVotes)
    .where(eq(commentVotes.commentId, commentId));

  const upvotes = votes.filter((vote) => vote.voteType === "upvote").length;
  const downvotes = votes.filter((vote) => vote.voteType === "downvote").length;

  return {
    target: "comment",
    id: commentId,
    upvotes,
    downvotes,
    viewerHasUpvoted: votes.some((vote) => vote.userId === viewerId && vote.voteType === "upvote"),
    viewerHasDownvoted: votes.some((vote) => vote.userId === viewerId && vote.voteType === "downvote"),
  };
}
